import {
  type PermissionGrant,
  type PermissionName,
  type PermissionReport,
  type PingRequest,
  type PongReply,
  type WorkerReply,
  type WorkerRequest,
  WORKING_NOTICE,
  type WorkingNotice,
} from "./messages.ts";
import { type ErrorPart, NotoriousError, toNotoriousError } from "@notorious/validation/errors";
import { captureErrors, type ErrorScope, fromWire } from "@notorious/validation/errorReports";
import { ProtocolError } from "./result.ts";
import { PART_OF_ROLE, type ThreadRole } from "./threads.ts";
import { errorReply, parseWorkerReply, parseWorkerRequest, readMessageId } from "./validate.ts";
import { PROTOCOL_VERSION } from "./version.ts";
import { listeningDeadline } from "./listeningDeadline.ts";
import { sendPulsesTo } from "./workerPulse.ts";
import {
  adoptWorkerLife,
  idleIfStopped,
  lifeMessage,
  markBusy,
  type StopOutcome,
  stopWorker,
  vitalsOf,
  type WorkerVitals,
} from "./workerLife.ts";
import { check } from "@notorious/validation";

/**
 * Reports which permissions this thread holds in full.
 */
export function reportPermissions(): PermissionReport {
  const grant = (name: PermissionName): PermissionGrant =>
    Deno.permissions.querySync({ name }).state === "granted" ? "full" : "restricted";
  return {
    read: grant("read"),
    write: grant("write"),
    net: grant("net"),
    env: grant("env"),
    run: grant("run"),
    ffi: grant("ffi"),
    sys: grant("sys"),
  };
}

/**
 * True for any object: its fields can be looked up by name, each answering `unknown`.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/**
 * The answer a thread gives to a ping.
 */
export function pong(request: PingRequest, role: ThreadRole): PongReply {
  return {
    type: "pong",
    id: request.id,
    role,
    protocol: PROTOCOL_VERSION,
    permissions: reportPermissions(),
  };
}

/**
 * The part of a worker's global scope that `serveWorker` uses.
 */
export interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  /**
   * Posts a reply, or the working notice a long task's pulses send (`workerPulse.ts`).
   */
  postMessage(message: WorkerReply | WorkingNotice): void;
  /**
   * Where the thread's unhandled errors and rejections are heard: a worker's `self`. A scope
   * without it (a test's) is served without capturing them.
   */
  addEventListener?: ErrorScope["addEventListener"];
  removeEventListener?: ErrorScope["removeEventListener"];
}

/**
 * Captures every error a thread leaves unhandled (ADR-0321): it is logged, and the core is told
 * of it as a typed error in an error reply with no id, just before the runtime ends the thread
 * and its supervisor starts it again.
 */
function captureThreadErrors(role: ThreadRole, scope: WorkerScope): void {
  const { addEventListener, removeEventListener } = scope;
  if (addEventListener === undefined || removeEventListener === undefined) return;
  const errorScope: ErrorScope = {
    addEventListener: (type, listener) => addEventListener.call(scope, type, listener),
    removeEventListener: (type, listener) => removeEventListener.call(scope, type, listener),
  };
  captureErrors(errorScope, {
    part: PART_OF_ROLE[role],
    report: (error) => scope.postMessage(errorReply(null, "handler_failed", error.message, error)),
  });
}

/**
 * Answers the core's messages inside a worker: each incoming message is validated, a ping
 * gets a pong naming `role`, and anything unreadable gets a named error reply rather than
 * an exception. A thread with messages of its own passes `handle`, which is offered each
 * message first and answers true when it took it; it must validate what it takes.
 */
export function serveWorker(
  role: ThreadRole,
  scope: WorkerScope,
  handle?: (data: unknown, ports: readonly MessagePort[]) => boolean,
): void {
  captureThreadErrors(role, scope);
  // A long task's pulses tell the core this thread is working while it cannot read a ping.
  sendPulsesTo((notice) => scope.postMessage(notice));
  scope.onmessage = (event: MessageEvent) => {
    // The supervisor's first message hands the thread its life (ADR-0451); from then on each
    // message marks it busy until its event loop turns again.
    if (adoptWorkerLife(event.data)) return;
    markBusy();
    try {
      receive(role, scope, event, handle);
    } finally {
      // A thread ended while this message ran never fires its timers again, so it says it is
      // idle here, once the message is done.
      idleIfStopped();
    }
  };
  scope.onmessageerror = () => {
    scope.postMessage(errorReply(null, "invalid_message", "a message could not be read"));
  };
}

/**
 * Answers one message: the thread's own handler first, then the typed requests every thread
 * answers.
 */
function receive(
  role: ThreadRole,
  scope: WorkerScope,
  event: MessageEvent,
  handle?: (data: unknown, ports: readonly MessagePort[]) => boolean,
): void {
  try {
    if (handle?.(event.data, event.ports ?? []) === true) return;
  } catch (error) {
    // The core is told why by the typed error itself, in its wire form.
    const typed = toNotoriousError(error, PART_OF_ROLE[role]);
    const message = typed.message === "" ? "the handler failed" : typed.message;
    scope.postMessage(errorReply(readMessageId(event.data), "handler_failed", message, typed));
    return;
  }
  const parsed = parseWorkerRequest(event.data);
  if (!parsed.ok) {
    scope.postMessage(
      errorReply(readMessageId(event.data), parsed.problem.code, parsed.problem.message),
    );
    return;
  }
  scope.postMessage(answer(parsed.value, role));
}

function answer(request: WorkerRequest, role: ThreadRole): WorkerReply {
  try {
    return pong(request, role);
  } catch (error) {
    const typed = toNotoriousError(error, PART_OF_ROLE[role]);
    return errorReply(request.id, "handler_failed", typed.message, typed);
  }
}

/**
 * The part of a Worker that `WorkerChannel` uses.
 */
export interface WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(
    message: WorkerRequest | Readonly<Record<string, unknown>>,
    transfer?: Transferable[],
  ): void;
  terminate(): void;
}

interface Pending {
  /**
   * True for a thread message of the thread's own, whose reply is not a typed worker reply.
   */
  readonly raw: boolean;
  readonly resolve: (reply: WorkerReply) => void;
  readonly resolveRaw?: (reply: Readonly<Record<string, unknown>>) => void;
  readonly reject: (error: ProtocolError) => void;
  /**
   * Cancels the request's deadline.
   */
  readonly cancel: () => void;
}

/**
 * How long a request waits for its reply unless told otherwise.
 */
export const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * The core's side of a thread: sends typed requests, matches each reply to its request by
 * id, validates every reply, and turns silence into a timeout rather than a hang.
 */
export class WorkerChannel {
  readonly #worker: WorkerLike;
  readonly #pending = new Map<number, Pending>();
  #nextId = 1;
  #closed = false;
  /**
   * When the core last heard anything from the thread: a reply, a notice or a pulse.
   */
  #lastHeard = Number.NEGATIVE_INFINITY;
  readonly #failureListeners = new Set<(error: ProtocolError) => void>();
  readonly #noticeListeners = new Set<(data: unknown) => void>();
  /**
   * The streams open now, by the id their start message carried: a thread that answers one message
   * with many (a model's turn) sends each with that id, and each goes to its stream's listener.
   */
  readonly #streams = new Map<number, (data: Readonly<Record<string, unknown>>) => void>();
  readonly #part: ErrorPart;
  /**
   * The life the thread shares with its supervisor, which a stop reads (ADR-0451); null for a
   * thread started without one.
   */
  readonly #life: Int32Array | null;
  #stopped: Promise<StopOutcome> | null = null;
  /**
   * The typed error the thread said it failed with before it stopped, if it said one.
   */
  #threadError: NotoriousError | null = null;

  /**
   * Talks to `worker`, which is the `part` of the app its errors are said to come from.
   */
  constructor(worker: WorkerLike, part: ErrorPart = "core", life: Int32Array | null = null) {
    this.#worker = worker;
    this.#part = part;
    this.#life = life;
    // The thread's life goes first, so it is BUSY from its first real message on (ADR-0451).
    if (life !== null) worker.postMessage(lifeMessage(life));
    worker.onmessage = (event) => this.#receive(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      const error = new ProtocolError(
        "closed",
        `the thread stopped: ${event.message}`,
        this.#threadError === null ? {} : { cause: this.#threadError },
      );
      this.#failAll(error);
      // The thread is gone: nothing more is sent, and whoever supervises it is told.
      this.#closed = true;
      this.#worker.terminate();
      for (const listener of this.#failureListeners) listener(error);
    };
  }

  /**
   * Tells `listener` each message the thread posts that answers no request (it has no id),
   * such as a long task's progress.
   */
  onNotice(listener: (data: unknown) => void): void {
    this.#noticeListeners.add(listener);
  }

  /**
   * Tells `listener` when the thread stops with an error of its own (not when it is closed),
   * so its supervisor can restart it.
   */
  onFailure(listener: (error: ProtocolError) => void): void {
    this.#failureListeners.add(listener);
  }

  /**
   * True once the channel is closed, by `close` or by the thread failing.
   */
  get closed(): boolean {
    return this.#closed;
  }

  /**
   * Sends a ping and resolves with the pong.
   */
  async ping(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<PongReply> {
    const reply = await this.request({ type: "ping", id: this.#takeId() }, timeoutMs);
    if (reply.type !== "pong") {
      throw new ProtocolError(reply.code, reply.message, this.#typedError(reply));
    }
    return reply;
  }

  /**
   * Asks whether the thread is alive, as its supervisor does (#1436): resolves with its pong;
   * with null when no pong came within `timeoutMs` but the thread was heard from meanwhile,
   * since a thread working through one long task says so with its pulses; and rejects as a
   * timeout only when the thread was silent the whole time.
   */
  async alive(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<PongReply | null> {
    const asked = performance.now();
    try {
      return await this.ping(timeoutMs);
    } catch (error) {
      if (
        error instanceof ProtocolError && error.reason === "timeout" && this.#lastHeard >= asked
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Sends one request and resolves with its reply, or rejects on timeout or close. The timeout
   * is counted in time the core could listen (`listeningDeadline.ts`).
   */
  request(message: WorkerRequest, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<WorkerReply> {
    if (this.#closed) return Promise.reject(new ProtocolError("closed", "the channel is closed"));
    if (this.#pending.has(message.id)) {
      return Promise.reject(
        new ProtocolError("invalid_message", `request id ${message.id} is already waiting`),
      );
    }
    return new Promise((resolve, reject) => {
      const cancel = listeningDeadline(timeoutMs, () => {
        this.#pending.delete(message.id);
        reject(new ProtocolError("timeout", `no reply to ${message.type} within ${timeoutMs} ms`));
      });
      this.#pending.set(message.id, { raw: false, resolve, reject, cancel });
      this.#worker.postMessage(message);
    });
  }

  /**
   * Sends one of the thread's own messages (such as `vault.start`), with any ports to hand
   * over, and resolves with the reply that carries its id. An error reply rejects with its
   * code and message. The caller reads the reply's fields, since only it knows their shape.
   */
  call(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    transfer: readonly Transferable[] = [],
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<Readonly<Record<string, unknown>>> {
    if (this.#closed) return Promise.reject(new ProtocolError("closed", "the channel is closed"));
    const id = this.#takeId();
    return new Promise((resolve, reject) => {
      const cancel = listeningDeadline(timeoutMs, () => {
        this.#pending.delete(id);
        reject(new ProtocolError("timeout", `no reply to ${message.type} within ${timeoutMs} ms`));
      });
      const resolveTyped = () => reject(new ProtocolError("invalid_message", "unexpected reply"));
      this.#pending.set(id, {
        raw: true,
        resolve: resolveTyped,
        resolveRaw: resolve,
        reject,
        cancel,
      });
      this.#worker.postMessage({ ...message, id }, [...transfer]);
    });
  }

  /**
   * Sends one of the thread's own messages that has no reply, with any ports to hand over.
   */
  /**
   * Starts a stream: sends `message` with a new id and hands every message the thread sends with
   * that id to `listener`, in order, until `end` is called or the channel closes. Answers the id
   * (the thread's later messages for the stream carry it) and the function that ends the stream.
   */
  stream(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    listener: (data: Readonly<Record<string, unknown>>) => void,
  ): { readonly id: number; readonly end: () => void } {
    if (this.#closed) throw new ProtocolError("closed", "the channel is closed");
    const id = this.#takeId();
    this.#streams.set(id, listener);
    try {
      this.#worker.postMessage({ ...message, id });
    } catch (error) {
      this.#streams.delete(id);
      throw error;
    }
    return { id, end: () => void this.#streams.delete(id) };
  }

  post(message: Readonly<Record<string, unknown>>, transfer: readonly Transferable[] = []): void {
    if (this.#closed) throw new ProtocolError("closed", "the channel is closed");
    this.#worker.postMessage(message, [...transfer]);
  }

  /**
   * Stops the thread and refuses every request still waiting. A thread with a life is asked to
   * stop first and ended once it is idle or its grace is over; one still running then is kept
   * in this thread's ledger of runaways (ADR-0451). `stopped` settles when it was ended.
   */
  close(): void {
    if (this.#closed) return;
    this.#failAll(new ProtocolError("closed", "the channel was closed"));
    this.#streams.clear();
    this.#closed = true;
    const life = this.#life;
    if (life === null) {
      this.#worker.terminate();
      this.#stopped = Promise.resolve("ended");
      return;
    }
    this.#stopped = stopWorker(life, () => this.#worker.terminate(), { part: this.#part });
  }

  /**
   * What the thread's life says of it without asking it (its beat and whether it runs code now),
   * for a supervisor to tell a worker that is slow or starved from one that is hung (ADR-0601);
   * null for a thread that was given no life.
   */
  vitals(): WorkerVitals | null {
    return this.#life === null ? null : vitalsOf(this.#life);
  }

  /**
   * How the last close ended the thread: `ended`, or `runaway` for one still running after its
   * grace; null before the channel is closed.
   */
  get stopped(): Promise<StopOutcome> | null {
    return this.#stopped;
  }

  #takeId(): number {
    const id = this.#nextId;
    this.#nextId = this.#nextId >= Number.MAX_SAFE_INTEGER ? 1 : this.#nextId + 1;
    return id;
  }

  /**
   * The typed error of an error reply, read from its wire form, or nothing when it carries none.
   */
  #typedError(reply: WorkerReply): { cause?: NotoriousError } {
    if (reply.type !== "error" || reply.error === undefined) return {};
    return { cause: fromWire(reply.error, this.#part) };
  }

  #receive(data: unknown): void {
    this.#lastHeard = performance.now();
    // A working notice says only that the thread is alive, which hearing it has recorded.
    if (check(WORKING_NOTICE, data).ok) return;
    const parsed = parseWorkerReply(data);
    const id = parsed.ok ? parsed.value.id : readMessageId(data);
    // A thread telling of an error nothing asked about is about to stop: its error is kept as
    // the cause of the failure the core sees next.
    if (
      id === null && parsed.ok && parsed.value.type === "error" && parsed.value.error !== undefined
    ) {
      this.#threadError = fromWire(parsed.value.error, this.#part);
      return;
    }
    if (id === null) {
      // A message with no id answers nothing: it is a notice, for whoever listens.
      for (const listener of this.#noticeListeners) listener(data);
      return;
    }
    const stream = id === null ? undefined : this.#streams.get(id);
    if (stream !== undefined && isRecord(data)) {
      stream(data);
      return;
    }
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    pending.cancel();
    // A thread's own reply is any plain object with the id; an error reply rejects with its
    // code and message.
    if (pending.raw) {
      if (parsed.ok && parsed.value.type === "error") {
        const reply = parsed.value;
        pending.reject(new ProtocolError(reply.code, reply.message, this.#typedError(reply)));
      } else if (isRecord(data)) {
        pending.resolveRaw?.(data);
      } else {
        pending.reject(new ProtocolError("invalid_message", "a reply is an object"));
      }
      return;
    }
    if (parsed.ok) pending.resolve(parsed.value);
    else pending.reject(new ProtocolError(parsed.problem.code, parsed.problem.message));
  }

  #failAll(error: ProtocolError): void {
    for (const [id, pending] of this.#pending) {
      pending.cancel();
      pending.reject(error);
      this.#pending.delete(id);
    }
  }
}
