/**
 * @module
 * A core for the page's tests that speaks the Core API as the app's core does: a request is
 * answered by the test's `answer`, a subscribe sends the topic's snapshot as its first event
 * and then replies, and `notoriousEvents` hands out the events after a cursor, waiting for
 * one when there are none.
 */
import type { PageBindings } from "../src/bridge.ts";

/**
 * The first event of a topic, as the test's `snapshot` makes it.
 */
export interface FakeSnapshot {
  readonly name: string;
  readonly data: unknown;
}

/**
 * What a test gives the fake core.
 */
export interface FakeCoreOptions {
  /**
   * Answers a request's value; a thrown error is the core's refusal.
   */
  readonly answer?: (method: string, params: unknown) => Promise<unknown>;
  /**
   * Makes a topic's snapshot; a thrown error refuses the subscribe, with the error's `problem`
   * when it has one.
   */
  readonly snapshot?: (topic: string) => Promise<FakeSnapshot>;
}

/**
 * The fake core and what the page did to it.
 */
export interface FakeCore {
  readonly bindings: PageBindings;
  /**
   * Every message the page sent, in order.
   */
  readonly sent: unknown[];
  /**
   * The topics the page follows now.
   */
  following(): string[];
  /**
   * Sends an event on a topic the page follows; one it does not follow is dropped.
   */
  push(topic: string, name: string, data: unknown): void;
  /**
   * Answers the page's next events call with a restart, as when it fell too far behind.
   */
  restart(): void;
  /**
   * Sends an event numbered `seq` on a topic the page follows, as a resumed topic or a topic
   * followed anew sends it.
   */
  resend(topic: string, seq: number, name: string, data: unknown): void;
}

/**
 * A field of a message the page sent, read without trusting its shape.
 */
function field(message: unknown, name: string): unknown {
  return typeof message === "object" && message !== null ? Reflect.get(message, name) : undefined;
}

/**
 * Answers a message's reply: the value `run` answers, or its error as a refusal with the
 * error's `problem` when it has one.
 */
function reply(id: unknown, run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    (value) => ({ type: "reply", id, ok: true, value: value ?? null }),
    (error: Error) => {
      const problem = Reflect.get(error, "problem");
      const facts = Reflect.get(error, "facts");
      return {
        type: "reply",
        id,
        ok: false,
        error: {
          code: "refused",
          message: error.message,
          problem: typeof problem === "string" ? problem : null,
          retryAfter: null,
          ...(facts === undefined ? {} : { facts }),
        },
      };
    },
  );
}

/**
 * The fake core's topics and queued events, and the two bound functions over them.
 */
class FakeCoreState {
  readonly sent: unknown[] = [];
  readonly topics = new Map<string, number>();
  readonly #events: { cursor: number; event: unknown }[] = [];
  readonly #waiters = new Set<() => void>();
  readonly #options: Required<FakeCoreOptions>;
  #cursor = 0;
  #restarting = false;

  constructor(options: Required<FakeCoreOptions>) {
    this.#options = options;
  }

  push(topic: string, name: string, data: unknown): void {
    const seq = this.topics.get(topic);
    if (seq === undefined) return;
    this.topics.set(topic, seq + 1);
    this.#cursor++;
    const event = { type: "event", topic, seq: seq + 1, name, data };
    this.#events.push({ cursor: this.#cursor, event });
    this.#wake();
  }

  resend(topic: string, seq: number, name: string, data: unknown): void {
    this.#cursor++;
    this.#events.push({ cursor: this.#cursor, event: { type: "event", topic, seq, name, data } });
    this.#wake();
  }

  receive(message: unknown): Promise<unknown> {
    this.sent.push(message);
    const id = field(message, "id");
    const topic = String(field(message, "topic"));
    switch (field(message, "type")) {
      case "request": {
        const method = String(field(message, "method"));
        return reply(id, () => this.#options.answer(method, field(message, "params")));
      }
      case "subscribe":
        // As the core does: the snapshot is queued before the reply goes.
        return reply(id, async () => {
          const first = await this.#options.snapshot(topic);
          this.topics.set(topic, this.topics.get(topic) ?? 0);
          this.push(topic, first.name, first.data);
          return null;
        });
      default:
        this.topics.delete(topic);
        return reply(id, () => Promise.resolve(null));
    }
  }

  async next(after: number): Promise<unknown> {
    if (after < 0 || this.#restarting) {
      this.#restarting = false;
      return { cursor: this.#cursor, events: [], restart: true };
    }
    if (this.#cursor === after) await new Promise<void>((resolve) => this.#waiters.add(resolve));
    this.#waiters.clear();
    const events = this.#events.filter((entry) => entry.cursor > after).map((entry) => entry.event);
    return { cursor: this.#cursor, events, restart: false };
  }

  restart(): void {
    this.#restarting = true;
    this.#wake();
  }

  #wake(): void {
    for (const wake of [...this.#waiters]) wake();
  }
}

/**
 * Makes a fake core.
 */
export function fakeCore(options: FakeCoreOptions = {}): FakeCore {
  const state = new FakeCoreState({
    answer: options.answer ?? (() => Promise.resolve(null)),
    snapshot: options.snapshot ?? (() => Promise.resolve({ name: "app.snapshot", data: {} })),
  });
  return {
    bindings: {
      notoriousRequest: (message) => state.receive(message),
      notoriousEvents: (cursor) => state.next(cursor),
    },
    sent: state.sent,
    following: () => [...state.topics.keys()],
    push: (topic, name, data) => state.push(topic, name, data),
    restart: () => state.restart(),
    resend: (topic, seq, name, data) => state.resend(topic, seq, name, data),
  };
}

/**
 * Lets the page's pending promises and the events loop run.
 */
export function settle(milliseconds = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
