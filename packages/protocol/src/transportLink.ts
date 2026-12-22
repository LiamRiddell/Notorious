/**
 * @module
 * Many connections over one MessagePort, so a message sent to every subscriber of a board is
 * cloned once, not once for each (docs/architecture/core.md, Fast from the core to the screen,
 * ADR-0032). The core holds one link to each board worker (`TransportLink`) and makes each
 * writer's connection on it with `connect`; the board worker serves the link
 * (`TransportLinkServer`) and hands each connection to its collaboration server as an ordinary
 * `Transport`. Neither the server nor its clients know they share a port.
 *
 * Everything one end sends in a task goes out as one batch at the end of it. On the board
 * worker's side, a message object sent to several connections in that task (the board actor
 * sends one `changes`, `locks` and `presence` to every member of the board) travels once, with
 * the list of connections it is for, and the core hands the one copy to each of them. A
 * connection's own messages keep their order: a message joins an earlier group only when
 * nothing that connection was sent since is ahead of it.
 *
 * ```mermaid
 * flowchart LR
 *   ACTOR["Board actor: one changes message"] -->|"to s1, s2 ... s51"| SERVER["TransportLinkServer"]
 *   SERVER -->|"one batch, one clone"| LINK["TransportLink (core)"]
 *   LINK --> VIEW["the person's view"]
 *   LINK --> AGENTS["each agent's connection"]
 * ```
 *
 * A frame from the core is `[connection, kind, message]`; one from the board worker is
 * `[connections, kind, message]`. The kind opens a connection, carries a message or closes one,
 * so no message can be taken for a word of the link's own.
 */
import { FormatError, ignoreExpected, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { yieldToEventLoop } from "@notorious/common";
import type { PortLike, Transport } from "./transport.ts";

/**
 * A frame carries a message to its connection.
 */
const MESSAGE = 0;

/**
 * A frame opens a connection: the core's first frame for it.
 */
const OPEN = 1;

/**
 * A frame closes a connection, from either end.
 */
const CLOSE = 2;

/**
 * What a frame does.
 */
type FrameKind = typeof MESSAGE | typeof OPEN | typeof CLOSE;

/**
 * A frame from the board worker: the connections it is for, what it does, and its message.
 */
type ServerFrame = readonly [readonly number[], FrameKind, unknown];

/**
 * How many messages one link has carried, for tests and diagnostics.
 */
export interface LinkCounts {
  /**
   * Batches posted to the other end: one a task at most.
   */
  readonly posted: number;
  /**
   * Frames received from the other end.
   */
  readonly received: number;
  /**
   * Messages handed to a connection: a frame for several connections counts once for each.
   */
  readonly delivered: number;
}

/**
 * Whether `value` is a connection number a link gives: a whole number from 1.
 */
function isConnection(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Whether `value` is one of the frame kinds.
 */
function isKind(value: unknown): value is FrameKind {
  return value === MESSAGE || value === OPEN || value === CLOSE;
}

/**
 * Logs a batch or a frame that does not read as the link's, from the other end of the port.
 */
function logMalformed(what: string): void {
  logError(new FormatError({ message: `transport link: ${what}` }));
}

/**
 * One connection on a link, as the side that holds it sees it.
 */
class LinkedEnd implements Transport {
  readonly id: number;
  readonly #post: (frame: [number, FrameKind, unknown]) => void;
  readonly #forget: (id: number) => void;
  #handler: ((message: unknown) => void) | null = null;
  #onClose: (() => void) | null = null;
  #closed = false;

  constructor(
    id: number,
    post: (frame: [number, FrameKind, unknown]) => void,
    forget: (id: number) => void,
  ) {
    this.id = id;
    this.#post = post;
    this.#forget = forget;
  }

  send(message: unknown): void {
    if (!this.#closed) this.#post([this.id, MESSAGE, message]);
  }

  onMessage(handler: (message: unknown) => void): void {
    this.#handler = handler;
  }

  /**
   * Called once when either end closes; at once (on a later microtask) for a connection made on
   * a link that was already closed, so its holder is never left waiting.
   */
  onClose(handler: () => void): void {
    this.#onClose = handler;
    if (this.#closed) queueMicrotask(handler);
  }

  /**
   * Closes this connection and tells the other end, after what this end already sent.
   */
  close(): void {
    if (this.#closed) return;
    this.#post([this.id, CLOSE, null]);
    this.ended();
  }

  /**
   * Hands a message from the other end to the connection's handler.
   */
  deliver(message: unknown): void {
    if (!this.#closed) this.#handler?.(message);
  }

  /**
   * Ends the connection without telling the other end: it closed it, or the link is gone.
   */
  ended(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#forget(this.id);
    this.#onClose?.();
  }
}

/**
 * The counting both ends of a link keep.
 */
class Counter {
  posted = 0;
  received = 0;
  delivered = 0;

  get counts(): LinkCounts {
    return { posted: this.posted, received: this.received, delivered: this.delivered };
  }
}

/**
 * Posts `batch` on `port`; a batch that cannot be cloned is posted a frame at a time, and each
 * frame that still cannot is logged and answered by `refused`, so one bad message ends only the
 * connections it was for.
 */
function postBatch<Frame>(
  port: PortLike,
  batch: readonly Frame[],
  refused: (frame: Frame) => void,
): number {
  try {
    port.postMessage(batch);
    return 1;
  } catch (error) {
    // A message the port cannot clone: each frame alone, so the others still go.
    ignoreExpected(error, DOMException);
  }
  let posted = 0;
  for (const frame of batch) {
    try {
      port.postMessage([frame]);
      posted++;
    } catch (error) {
      logError(UnexpectedError.from(error));
      refused(frame);
    }
  }
  return posted;
}

/**
 * How long the core's end of a link delivers frames before it lets the thread's other work run,
 * in milliseconds (#1532).
 */
export const DELIVER_SLICE_MS = 8;

/**
 * The core's end of a link to one board worker: each `connect` is one writer's connection.
 */
export class TransportLink {
  readonly #port: PortLike;
  readonly #ends = new Map<number, LinkedEnd>();
  readonly #counter = new Counter();
  /**
   * The frames sent in this task: the connection, what each does, and its message.
   */
  #outgoing: [number, FrameKind, unknown][] = [];
  /**
   * The frames received and not yet delivered, and the next of them to deliver.
   */
  #inbox: unknown[] = [];
  #next = 0;
  /**
   * Whether delivery is resting a turn between two slices, how long it has delivered since the
   * thread last turned, and whether a turn is awaited to give that time back.
   */
  #resting = false;
  #spent = 0;
  #turned = false;
  #nextId = 1;
  #closed = false;

  constructor(port: PortLike) {
    this.#port = port;
    port.onmessage = (event: MessageEvent) => this.#receive(event.data);
    port.onmessageerror = () => {
      logMalformed("a batch from the board worker could not be read");
      this.close();
    };
  }

  /**
   * A new connection on the link. A link that is closed answers one that is closed already.
   */
  connect(): Transport {
    const end = new LinkedEnd(
      this.#nextId++,
      (frame) => this.#queue(frame),
      (id) => this.#ends.delete(id),
    );
    if (this.#closed) {
      end.ended();
      return end;
    }
    this.#ends.set(end.id, end);
    this.#queue([end.id, OPEN, null]);
    return end;
  }

  /**
   * How many connections are open on the link.
   */
  get connections(): number {
    return this.#ends.size;
  }

  /**
   * How many batches and frames the link has carried.
   */
  get counts(): LinkCounts {
    return this.#counter.counts;
  }

  /**
   * Ends every connection and lets the port go.
   */
  close(): void {
    if (this.#closed) return;
    this.detach();
    for (const end of [...this.#ends.values()]) end.ended();
  }

  /**
   * Lets the port go without ending any connection: the worker behind it is gone, and each
   * connection's holder ends it in its own words (a view whose board worker restarted says so).
   * What a connection sends after this goes nowhere, as it would to a worker that stopped.
   */
  detach(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#outgoing = [];
    this.#port.onmessage = null;
    this.#port.close();
  }

  #queue(frame: [number, FrameKind, unknown]): void {
    if (this.#closed) return;
    this.#outgoing.push(frame);
    if (this.#outgoing.length === 1) queueMicrotask(() => this.#flush());
  }

  #flush(): void {
    const batch = this.#outgoing;
    this.#outgoing = [];
    if (batch.length === 0 || this.#closed) return;
    this.#counter.posted += postBatch(this.#port, batch, ([id]) => this.#ends.get(id)?.close());
  }

  /**
   * Reads one batch from the board worker and hands each frame to its connections.
   */
  #receive(data: unknown): void {
    if (!Array.isArray(data)) {
      logMalformed("a batch from the board worker is not a list");
      return;
    }
    for (const frame of data) this.#inbox.push(frame);
    if (!this.#resting) this.#deliver();
  }

  /**
   * Hands frames to their connections until `DELIVER_SLICE_MS` have been spent since the thread
   * last turned, then rests a turn and carries on, so a batch of large messages (the parts of a
   * bulk change, #1532) never holds the core's thread for the whole of it. The time is counted
   * across messages: a queue of port messages, each small, is a stall of its own, since the
   * thread runs them one after another before a timer or a keystroke gets its turn (#1532). Frames
   * are delivered in the order they arrived, a batch that arrives while the link rests joining the
   * end of what waits.
   */
  #deliver(): void {
    // A turn of the thread went by while the link rested: the budget is whole again.
    if (this.#resting) this.#spent = 0;
    this.#resting = false;
    if (!this.#turned) {
      this.#turned = true;
      // The thread's next turn gives the whole budget back.
      void yieldToEventLoop().then(() => {
        this.#turned = false;
        this.#spent = 0;
      });
    }
    while (this.#next < this.#inbox.length) {
      if (this.#closed) break;
      if (this.#spent >= DELIVER_SLICE_MS) {
        this.#resting = true;
        void yieldToEventLoop().then(() => this.#deliver());
        return;
      }
      const started = performance.now();
      this.#receiveFrame(this.#inbox[this.#next++]);
      this.#spent += performance.now() - started;
    }
    this.#inbox = [];
    this.#next = 0;
  }

  #receiveFrame(frame: unknown): void {
    if (!Array.isArray(frame) || frame.length !== 3) {
      logMalformed("a frame from the board worker is not three parts");
      return;
    }
    const [to, kind, message]: unknown[] = frame;
    if (!Array.isArray(to) || !to.every(isConnection) || (kind !== MESSAGE && kind !== CLOSE)) {
      logMalformed("a frame from the board worker names no connections or no kind");
      return;
    }
    this.#counter.received++;
    for (const id of to) {
      const end = this.#ends.get(id);
      // A connection this end closed meanwhile hears nothing more.
      if (end === undefined) continue;
      if (kind === CLOSE) {
        end.ended();
        continue;
      }
      this.#counter.delivered++;
      end.deliver(message);
    }
  }
}

/**
 * One group of a batch the board worker sends: a message, and every connection it is for.
 */
interface Group {
  readonly kind: FrameKind;
  readonly message: unknown;
  readonly to: number[];
}

/**
 * The board worker's end of a link: each connection the core opens on it is handed to `accept`
 * as a `Transport`, and a message sent to several of them in one task travels once.
 */
export class TransportLinkServer {
  readonly #port: PortLike;
  readonly #accept: (transport: Transport) => void;
  readonly #ends = new Map<number, LinkedEnd>();
  readonly #counter = new Counter();
  /**
   * The highest connection the core has opened: a frame for one at or below it that is not
   * open is for a connection already closed.
   */
  #highest = 0;
  #groups: Group[] = [];
  /**
   * The group each message object of this batch went out in, the latest when it went twice.
   */
  #groupOf = new Map<object, number>();
  /**
   * The last group each connection was given a message in, in this batch.
   */
  #lastGroup = new Map<number, number>();
  #closed = false;

  constructor(port: PortLike, accept: (transport: Transport) => void) {
    this.#port = port;
    this.#accept = accept;
    port.onmessage = (event: MessageEvent) => this.#receive(event.data);
    port.onmessageerror = () => {
      logMalformed("a batch from the core could not be read");
      this.close();
    };
  }

  /**
   * How many connections are open on the link.
   */
  get connections(): number {
    return this.#ends.size;
  }

  /**
   * How many batches and frames the link has carried.
   */
  get counts(): LinkCounts {
    return this.#counter.counts;
  }

  /**
   * Ends every connection, as their server sees it, and lets the port go.
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const end of [...this.#ends.values()]) end.ended();
    this.#port.onmessage = null;
    this.#port.close();
  }

  /**
   * Reads one batch from the core and acts on each frame in order.
   */
  #receive(data: unknown): void {
    if (!Array.isArray(data)) {
      logMalformed("a batch from the core is not a list");
      return;
    }
    for (const frame of data) this.#receiveFrame(frame);
  }

  #receiveFrame(frame: unknown): void {
    if (!Array.isArray(frame) || frame.length !== 3) {
      logMalformed("a frame from the core is not three parts");
      return;
    }
    const [id, kind, message]: unknown[] = frame;
    if (!isConnection(id) || !isKind(kind)) {
      logMalformed("a frame from the core names no connection or no kind");
      return;
    }
    this.#counter.received++;
    if (kind === OPEN) {
      this.#open(id);
      return;
    }
    const end = this.#ends.get(id);
    // A frame for a connection this end closed meanwhile is dropped.
    if (end === undefined) return;
    if (kind === CLOSE) {
      end.ended();
      return;
    }
    this.#counter.delivered++;
    end.deliver(message);
  }

  /**
   * Opens a connection the core numbered `id`: numbers only grow, so one opened twice, or out of
   * order, is a fault of the core's and is logged.
   */
  #open(id: number): void {
    if (id <= this.#highest) {
      logMalformed(`connection ${id} was opened twice or out of order`);
      return;
    }
    this.#highest = id;
    const end = new LinkedEnd(
      id,
      ([to, kind, message]) => this.#queue(to, kind, message),
      (closed) => this.#ends.delete(closed),
    );
    this.#ends.set(id, end);
    this.#accept(end);
  }

  /**
   * Queues a message for one connection, joining the group already carrying that same object
   * when the connection has been sent nothing since that group.
   */
  #queue(id: number, kind: FrameKind, message: unknown): void {
    if (this.#closed) return;
    const shared = kind === MESSAGE && typeof message === "object" && message !== null;
    const group = shared ? this.#groupOf.get(message) : undefined;
    const last = this.#lastGroup.get(id) ?? -1;
    if (group !== undefined && group > last) {
      this.#groups[group]?.to.push(id);
      this.#lastGroup.set(id, group);
      return;
    }
    const index = this.#groups.push({ kind, message, to: [id] }) - 1;
    if (shared) this.#groupOf.set(message, index);
    this.#lastGroup.set(id, index);
    if (index === 0) queueMicrotask(() => this.#flush());
  }

  #flush(): void {
    const groups = this.#groups;
    this.#groups = [];
    this.#groupOf = new Map();
    this.#lastGroup = new Map();
    if (groups.length === 0 || this.#closed) return;
    const batch: ServerFrame[] = groups.map((group) => [group.to, group.kind, group.message]);
    this.#counter.posted += postBatch(this.#port, batch, ([to]) => {
      for (const id of to) this.#ends.get(id)?.close();
    });
  }
}

/**
 * The frame types, for tests that speak to one end of a link by hand.
 */
export const LINK_FRAMES = Object.freeze({ message: MESSAGE, open: OPEN, close: CLOSE });
