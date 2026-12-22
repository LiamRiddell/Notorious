/**
 * @module
 * The page's side of the bridge to the core (packages/core/src/pageBridge.ts), spoken in the
 * Core API (docs/architecture/core.md, The Core API). The page has nothing else; it cannot
 * reach the disk, the network or another process.
 *
 * - `call(method, params)` runs one method and answers its value, read through the method's
 *   reply schema in the Core API, so a screen takes the type the schema infers.
 * - `command(command, input, answer)` runs one registered command and reads its answer through
 *   the part of the Core API's COMMAND_ANSWER that command gives. No value reaches a screen
 *   unread.
 * - `subscribe(topic, listener)` follows a topic such as `board/<id>`: the listener hears the
 *   topic's snapshot first, then each event after it, in order.
 * - A loop on `notoriousEvents` hands each event to the listeners of its topic. The core sends
 *   each answer as JSON text, which crosses the webview as one copy and is parsed here (#1443).
 *   When the page fell too far behind, every topic is followed again with the last event number
 *   it heard, so the core sends what it missed, or a fresh snapshot when it no longer keeps that
 *   far back.
 * - The shell host's watchdog says in an events answer when the core restarts, is back (every
 *   topic is then followed again, as above) or was left stopped (#1273); `onRecovery` hears it.
 * - A request that changes something is kept until it is answered (pendingRequests.ts), and a
 *   page reloaded before the answer sends it again with the same id; the core answers it once.
 *   Ids start from a random number on each load, so a new page never reuses an old page's id.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Screen as Board screen
 *   participant Bridge as Page bridge
 *   participant Core
 *   Screen->>Bridge: subscribe board/A
 *   Bridge->>Core: subscribe id 4, board/A
 *   Core-->>Bridge: reply id 4, ok
 *   Bridge->>Core: notoriousEvents(cursor)
 *   Core-->>Bridge: board/A seq 1 board.snapshot
 *   Bridge-->>Screen: board.snapshot
 *   Screen->>Bridge: stop
 *   Bridge->>Core: unsubscribe id 5, board/A
 * ```
 */
import { delay } from "@notorious/common";
import {
  CORE_METHOD_TABLE,
  CORE_METHODS,
  CORE_SERVER_SCHEMAS,
  type CoreMethodName,
  type CoreMethodReply,
  type CoreRecoveryState,
  readPageEvents,
} from "@notorious/protocol";
import { boundFunction } from "./pageBindings.ts";
import { PendingRequests, sessionRequestStore } from "./pendingRequests.ts";
import { check, type Schema } from "@notorious/validation";
import {
  fallbackWhenExpected,
  FormatError,
  IOError,
  isExpected,
} from "@notorious/validation/errors";

/**
 * The bound functions the core gives the page.
 */
export interface PageBindings {
  notoriousRequest(message: unknown): Promise<unknown>;
  notoriousEvents(cursor: number): Promise<unknown>;
}

/**
 * A request to the core that failed: the core refused it with its reason, or answered what does
 * not read (`reached`, code `bridge.refused`), or the request never reached it, the core
 * restarting or the page leaving as it was sent (`bridge.unanswered`, with the binding's own
 * failure as its cause). A request to the core travels a channel, so it is an `IOError`.
 */
export class BridgeError extends IOError {
  /**
   * A finer reason the page can act on: why a folder was refused for a vault (S-FOLDER-PICK),
   * or `unavailable` for a board stopped after failing too often.
   */
  readonly problem: string | undefined;
  /**
   * The safe facts of the refusal, numbers the core measured (the sizes of a full drive, #2991);
   * none for a refusal that carried none.
   */
  readonly facts: Readonly<Record<string, number>>;
  /**
   * True when the core answered: a refusal is an answer, and the request is not sent again.
   */
  readonly reached: boolean;

  constructor(
    message: string,
    problem?: string,
    unanswered?: { readonly cause: unknown },
    facts: Readonly<Record<string, number>> = {},
  ) {
    super({
      code: unanswered === undefined ? "bridge.refused" : "bridge.unanswered",
      message,
      ...(unanswered === undefined ? {} : { cause: unanswered.cause }),
    });
    this.name = "BridgeError";
    this.problem = problem;
    this.facts = facts;
    this.reached = unanswered === undefined;
  }
}

/**
 * A refusal reply without its `facts`, for the page to take a refusal whose facts do not read as
 * the refusal they come with (#2991); anything that is not a refusal object is left as it is.
 */
function withoutFacts(reply: unknown): unknown {
  const error = typeof reply === "object" && reply !== null ? Reflect.get(reply, "error") : null;
  if (typeof error !== "object" || error === null) return reply;
  const rest = Object.entries(error).filter(([name]) => name !== "facts");
  return { ...Object.fromEntries(Object.entries(reply ?? {})), error: Object.fromEntries(rest) };
}

/**
 * The failures of a call to the core the page has an answer ready for: a refusal, a request the
 * core never answered, and an answer that does not read.
 */
const CORE_FAILURES = [BridgeError, FormatError];

/**
 * `fallback` when `error` is a failed call to the core, and `error` thrown on otherwise: the
 * handler of a call to the core whose failure changes nothing,
 * `.catch((error) => unlessCoreFailed(error, undefined))`.
 */
export function unlessCoreFailed<Value>(error: unknown, fallback: Value): Value {
  return fallbackWhenExpected(error, fallback, ...CORE_FAILURES);
}

/**
 * One event on a topic the page follows: its name (`board.patch`) and its data, which the
 * listener reads against the event's schema.
 */
export interface PageEvent {
  readonly topic: string;
  readonly name: string;
  readonly data: unknown;
}

/**
 * Hears the events of one topic.
 */
export type TopicListener = (event: PageEvent) => void;

/**
 * How long to wait before asking again after the events call failed.
 */
const RETRY_MS = 500;

/**
 * How many events calls in a row must fail before the page takes the core as stopped (#237): one
 * failure is a hiccup; two, a second apart, are not.
 */
export const LOST_AFTER = 2;

/**
 * Reads an event's data against its schema: the value, or null when it does not fit.
 */
export function readEventData<Value>(schema: Schema<Value>, event: PageEvent): Value | null {
  const read = check(schema, event.data, event.name);
  return read.ok ? read.value : null;
}

/**
 * How long an events call may go unanswered before the page makes it again: the core answers
 * after 25 seconds at most (EVENT_WAIT_MS in the core's page bridge), so this is a little more.
 */
export const EVENTS_ANSWER_MS = 30_000;

/**
 * Waits for `call` for at most `ms`: its value, or that it did not answer. A call that answers
 * later is ignored; one that throws throws.
 */
export async function answeredWithin<Value>(
  call: Promise<Value>,
  ms: number,
): Promise<{ readonly answered: true; readonly value: Value } | { readonly answered: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ readonly answered: false }>((resolve) => {
    timer = setTimeout(() => resolve({ answered: false }), ms);
  });
  try {
    return await Promise.race([call.then((value) => ({ answered: true as const, value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The first request id of a page load: a random whole number below 2^51, so ids from two loads
 * of the page do not meet and there is room to count up from it.
 */
export function firstRequestId(random: () => number = Math.random): number {
  const drawn = random();
  const fraction = Number.isFinite(drawn) && drawn >= 0 && drawn < 1 ? drawn : 0;
  return Math.floor(fraction * 2 ** 51) + 1;
}

/**
 * Where the page keeps its unanswered requests, and its first request id; tests give their own.
 */
export interface BridgeOptions {
  readonly pending?: PendingRequests;
  readonly firstId?: number;
  /**
   * How long an events call may go unanswered before it is made again, in milliseconds; the
   * core answers within EVENT_WAIT_MS, so this is a little more than that.
   */
  readonly answerMs?: number;
}

/**
 * The page's bridge.
 */
export class Bridge {
  readonly #bindings: PageBindings;
  readonly #answerMs: number;
  readonly #topics = new Map<string, Set<TopicListener>>();
  /**
   * The number of the last event each followed topic delivered, so an event heard twice is
   * dropped and a topic followed again resumes after it.
   */
  readonly #lastSeq = new Map<string, number>();
  readonly #pending: PendingRequests;
  #running = false;
  #nextId: number;
  /**
   * Resolves once the events loop knows where events stand, so a subscription sent before it
   * cannot have its snapshot counted as already seen.
   */
  #ready: Promise<void>;
  #markReady: () => void = () => {};
  /**
   * Whether the core answers the events calls, and who hears it change.
   */
  #connected = true;
  readonly #connection = new Set<(connected: boolean) => void>();
  readonly #recovery = new Set<(state: CoreRecoveryState) => void>();

  constructor(bindings: PageBindings, options: BridgeOptions = {}) {
    this.#bindings = bindings;
    this.#answerMs = options.answerMs ?? EVENTS_ANSWER_MS;
    this.#pending = options.pending ?? new PendingRequests(null);
    this.#nextId = options.firstId ?? firstRequestId();
    this.#ready = new Promise<void>((resolve) => this.#markReady = resolve);
  }

  /**
   * The bindings on `window`, or undefined when the page is not inside the app.
   */
  static fromWindow(scope: unknown): Bridge | undefined {
    const request = boundFunction(scope, "notoriousRequest");
    const events = boundFunction(scope, "notoriousEvents");
    if (request === undefined || events === undefined) return undefined;
    return new Bridge({
      notoriousRequest: (message) => Promise.resolve(request(message)),
      notoriousEvents: (cursor) => Promise.resolve(events(cursor)),
    }, { pending: new PendingRequests(sessionRequestStore(scope)) });
  }

  /**
   * Runs a method and answers its value, read through the method's reply schema, or throws a
   * BridgeError with the core's reason, or naming the field when the value does not fit.
   */
  async call<Name extends CoreMethodName>(
    method: Name,
    params: Record<string, unknown> = {},
  ): Promise<CoreMethodReply<Name>> {
    const schema: Schema<CoreMethodReply<Name>> = CORE_METHOD_TABLE[method].reply;
    const read = check(schema, await this.#run(method, params), method);
    if (!read.ok) {
      const { path, message } = read.problem;
      throw new BridgeError(
        `the core answered ${method} with something unreadable: ${path} ${message}`,
      );
    }
    return read.value;
  }

  /**
   * Runs a registered command outside a board and answers what it answers, read through
   * `answer`: the part of the Core API's COMMAND_ANSWER the command gives (a tree edit's
   * TREE_CHANGE, an app command's APP_SNAPSHOT, an export's EXPORT_RESULT). Throws a BridgeError
   * with the core's reason, or naming the command and field when the answer does not fit.
   */
  async command<Answer>(
    command: string,
    input: Readonly<Record<string, unknown>>,
    answer: Schema<Answer>,
  ): Promise<Answer> {
    const read = check(answer, await this.#run("command.run", { command, input }), command);
    if (!read.ok) {
      const { path, message } = read.problem;
      throw new BridgeError(
        `the core answered ${command} with something unreadable: ${path} ${message}`,
      );
    }
    return read.value;
  }

  /**
   * Runs a method and answers its value unread, or throws a BridgeError with the core's reason.
   */
  async #run(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.#nextId++;
    // A request that changes something is kept until answered, so a reload sends it again.
    const kept = CORE_METHODS.get(method)?.remembered === true;
    if (kept) this.#pending.keep({ id, method, params });
    try {
      const value = await this.#send({ type: "request", id, method, params });
      if (kept) this.#pending.forget(id);
      return value;
    } catch (error) {
      // Refused is an answer; a request that never reached the core (the page unloading as it
      // was sent) stays kept for the next load.
      if (kept && error instanceof BridgeError && error.reached) this.#pending.forget(id);
      throw error;
    }
  }

  /**
   * Sends again each request an earlier load of the page sent and never heard back about,
   * with its own id, so the core answers it once; each is forgotten once answered.
   */
  async resend(): Promise<void> {
    for (const request of this.#pending.waiting) {
      try {
        await this.#send({ type: "request", ...request });
        this.#pending.forget(request.id);
      } catch (error) {
        // A refusal is the answer; a request still unanswered stays for the next load.
        if (!(error instanceof BridgeError)) throw error;
        if (error.reached) this.#pending.forget(request.id);
      }
    }
  }

  /**
   * Follows `topic`: the listener hears its snapshot, then each event after it. Answers a
   * function that stops following, or throws a BridgeError when the core refuses the topic.
   */
  async subscribe(topic: string, listener: TopicListener): Promise<() => void> {
    const listeners = this.#topics.get(topic) ?? new Set<TopicListener>();
    listeners.add(listener);
    this.#topics.set(topic, listeners);
    try {
      // Following a topic again sends a fresh snapshot, so a second listener hears one too.
      await this.#follow(topic);
    } catch (error) {
      this.#forget(topic, listener);
      throw error;
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.#forget(topic, listener);
    };
  }

  /**
   * Asks the core for a fresh snapshot of a topic the page follows (a board opened again after
   * its worker failed). Its listeners hear it as they hear the first.
   */
  async refresh(topic: string): Promise<void> {
    if (this.#topics.has(topic)) await this.#follow(topic);
  }

  /**
   * The topics the page follows now.
   */
  get topics(): readonly string[] {
    return [...this.#topics.keys()];
  }

  /**
   * Starts asking the core for events, each call waiting until something happens.
   */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.#loop();
  }

  stop(): void {
    this.#running = false;
  }

  /**
   * Sends one subscribe, after the events loop knows where events stand.
   */
  async #follow(topic: string, after: number | null = null): Promise<void> {
    this.start();
    await this.#ready;
    await this.#send({ type: "subscribe", id: this.#nextId++, topic, after });
  }

  /**
   * Drops one listener; the last one to go stops the topic in the core.
   */
  #forget(topic: string, listener: TopicListener): void {
    const listeners = this.#topics.get(topic);
    if (listeners === undefined || !listeners.delete(listener) || listeners.size > 0) return;
    this.#topics.delete(topic);
    // Followed again later, the topic is a new subscription numbered from 1.
    this.#lastSeq.delete(topic);
    void this.#send({ type: "unsubscribe", id: this.#nextId++, topic }).catch((error) =>
      unlessCoreFailed(error, undefined)
    );
  }

  /**
   * Sends one message and reads its reply: the value, or a BridgeError with the reason.
   */
  async #send(message: Record<string, unknown>): Promise<unknown> {
    const reply = await this.#reached(this.#bindings.notoriousRequest(message));
    const replied = check(CORE_SERVER_SCHEMAS.replied, reply);
    if (replied.ok) return replied.value.value;
    // Facts that do not read are ignored: the refusal is still the core's answer, without them.
    const refused = check(CORE_SERVER_SCHEMAS.refused, reply);
    const read = refused.ok ? refused : check(CORE_SERVER_SCHEMAS.refused, withoutFacts(reply));
    if (!read.ok) throw new BridgeError("the core answered something unreadable");
    const { message: reason, problem, facts } = read.value.error;
    throw new BridgeError(reason, problem ?? undefined, undefined, facts ?? {});
  }

  async #loop(): Promise<void> {
    let cursor = -1;
    let failures = 0;
    while (this.#running) {
      try {
        const waited = await answeredWithin(
          this.#reached(this.#bindings.notoriousEvents(cursor)),
          this.#answerMs,
        );
        // The runtime can lose the answer to a call that was waiting when another window was made
        // or closed (a render window, ADR-0273); the call is made again from the same cursor.
        if (!waited.answered) continue;
        // The core sends the answer as JSON text (#1443); the host's own words come as objects.
        const answer = readPageEvents(waited.value);
        if (!answer.ok) throw new FormatError({ message: answer.problem.message, part: "page" });
        failures = 0;
        this.#setConnected(true);
        const { restart, events, core } = answer.value;
        if (core !== undefined) { for (const listener of [...this.#recovery]) listener(core); }
        const missed = restart && cursor !== -1;
        cursor = answer.value.cursor;
        this.#markReady();
        // The first answer only says where events stand. A later restart means some were
        // missed: this answer's events come after a gap, so each topic is followed again from
        // the last event it heard, and the core sends the gap and these events in order.
        if (missed) this.#followAgain();
        else for (const raw of events) this.#deliver(raw);
      } catch (error) {
        // The events call failed or answered what does not read: counted, then asked again. A
        // listener that threw is no lost core: it goes to the page's watchdog.
        if (isExpected(error, CORE_FAILURES)) failures++;
        else reportError(error);
        if (failures >= LOST_AFTER) this.#setConnected(false);
        await delay(RETRY_MS);
      }
    }
  }

  /**
   * Takes the core as answering or not, telling the listeners when that changes.
   */
  #setConnected(connected: boolean): void {
    if (connected === this.#connected) return;
    this.#connected = connected;
    for (const listener of [...this.#connection]) listener(connected);
  }

  /**
   * Whether the core answers the page's events calls (#237).
   */
  get connected(): boolean {
    return this.#connected;
  }

  /**
   * Calls `listener` each time the core stops or starts answering; answers the function that
   * stops listening.
   */
  onConnection(listener: (connected: boolean) => void): () => void {
    this.#connection.add(listener);
    return () => this.#connection.delete(listener);
  }

  /**
   * Calls `listener` with each word of the host's watchdog on the core: it restarts, it is back,
   * or it was left stopped (#1273); answers the function that stops listening.
   */
  onRecovery(listener: (state: CoreRecoveryState) => void): () => void {
    this.#recovery.add(listener);
    return () => this.#recovery.delete(listener);
  }

  /**
   * Follows every topic again after missed events, so each hears a fresh snapshot.
   */
  #followAgain(): void {
    for (const topic of this.#topics.keys()) {
      void this.#follow(topic, this.#lastSeq.get(topic) ?? null).catch((error) =>
        unlessCoreFailed(error, undefined)
      );
    }
  }

  /**
   * `call` as a call to the core: what it answers, or a `BridgeError` saying the core did not
   * answer, with the binding's failure as its cause.
   */
  async #reached<Value>(call: Promise<Value>): Promise<Value> {
    try {
      return await call;
    } catch (cause) {
      throw new BridgeError("the core did not answer the page", undefined, { cause });
    }
  }

  /**
   * Hands one event to its topic's listeners; anything that is not an event is dropped.
   */
  #deliver(raw: unknown): void {
    const read = check(CORE_SERVER_SCHEMAS.event, raw);
    if (!read.ok) return;
    const { topic, seq, name, data } = read.value;
    const listeners = this.#topics.get(topic);
    if (listeners === undefined) return;
    // An event already heard (sent again with what a resumed topic missed) is heard once. A
    // snapshot starts the count over: a topic followed anew is numbered from 1 again.
    const snapshot = name.endsWith(".snapshot");
    if (!snapshot && seq <= (this.#lastSeq.get(topic) ?? 0)) return;
    this.#lastSeq.set(topic, seq);
    for (const listener of [...listeners]) listener({ topic, name, data });
  }
}

/**
 * Follows a topic for as long as the effect that calls it lives, answering the cleanup.
 * A refusal goes to `refused`; a topic left before the core answered is stopped at once.
 */
export function follow(
  bridge: Bridge,
  topic: string,
  listener: TopicListener,
  refused: (error: unknown) => void,
): () => void {
  let stop = () => {};
  let left = false;
  bridge.subscribe(topic, listener).then((stopping) => {
    if (left) stopping();
    else stop = stopping;
  }, refused);
  return () => {
    left = true;
    stop();
  };
}
