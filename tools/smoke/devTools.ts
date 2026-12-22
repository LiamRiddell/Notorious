/**
 * @module
 * The DevTools connection the everyday run (#1379) drives the built app's page through. WebView2
 * opens DevTools on the port the run asked for (`--remote-debugging-port=0`, so the system
 * chooses one) and writes the port into the profile's `DevToolsActivePort` file; the run reads
 * it, lists the targets at `/json`, picks the app's page and talks to it over one WebSocket in
 * the DevTools protocol: a numbered request, answered by a reply with the same number. Events
 * the browser sends unasked are passed over. Every answer is read through a schema, and a reply
 * that does not come within `REPLY_TIMEOUT_MS` is a `TimeoutError`, so a hung page stops the
 * run with a reason rather than holding it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Everyday run
 *   participant Profile as DevToolsActivePort
 *   participant Browser as WebView2 DevTools
 *   Run->>Profile: read the port
 *   Run->>Browser: GET /json
 *   Browser-->>Run: targets, the app's page among them
 *   Run->>Browser: WebSocket: id 1, Runtime.evaluate
 *   Browser-->>Run: id 1, result
 * ```
 */
import {
  check,
  checkJson,
  fieldsOf,
  type InferReadonly,
  list,
  number,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";
import {
  FormatError,
  InvalidOperationError,
  IOError,
  NotFoundError,
  TimeoutError,
} from "@notorious/validation/errors";

/**
 * The file WebView2 writes the DevTools port into, in the profile's `EBWebView` folder.
 */
export const ACTIVE_PORT_FILE = "DevToolsActivePort";

/**
 * How long one DevTools request may take before the run gives up on it.
 */
export const REPLY_TIMEOUT_MS = 30_000;

/**
 * The longest `DevToolsActivePort` file read.
 */
export const MAX_ACTIVE_PORT_FILE = 1_000;

/**
 * The port in a `DevToolsActivePort` file's first line, or null when the file does not hold
 * one: empty, too long, or a first line that is not a port from 1 to 65535.
 */
export function activePort(fileText: string): number | null {
  if (typeof fileText !== "string" || fileText.length > MAX_ACTIVE_PORT_FILE) return null;
  const first = fileText.split(/\r?\n/, 1)[0] ?? "";
  if (!/^\d{1,5}$/.test(first)) return null;
  const port = Number(first);
  return port >= 1 && port <= 65_535 ? port : null;
}

/**
 * One DevTools target, as `/json` lists it.
 */
export const TARGET = fieldsOf({
  type: text({ max: 100 }),
  url: text({ max: 10_000 }),
  webSocketDebuggerUrl: optional(text({ max: 10_000 })),
});

/**
 * One target, read.
 */
export type Target = InferReadonly<typeof TARGET>;

/**
 * The target list `/json` answers.
 */
export const TARGETS = list(TARGET, { max: 1_000 });

/**
 * The app's page among `targets`: a page served from this computer at the page host's root
 * with a WebSocket to reach it, or null when there is none yet.
 */
export function appPage(targets: readonly Target[]): Target | null {
  return targets.find((target) =>
    target.type === "page" && /^http:\/\/127\.0\.0\.1:\d{1,5}\/[0-9a-f]*$/.test(target.url) &&
    typeof target.webSocketDebuggerUrl === "string" &&
    target.webSocketDebuggerUrl.startsWith("ws://127.0.0.1:")
  ) ?? null;
}

/**
 * A message from DevTools: a reply carries the request's number and a result or an error; an
 * event carries a method and no number.
 */
export const DEVTOOLS_MESSAGE = fieldsOf({
  id: optional(number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true })),
  result: optional(unknownValue()),
  error: optional(fieldsOf({ message: text({ max: 10_000 }) })),
});

/**
 * One message, read.
 */
export type DevToolsMessage = InferReadonly<typeof DEVTOOLS_MESSAGE>;

/**
 * The way a session sends text and hears messages: a WebSocket, or a stand-in in tests.
 */
export interface DevToolsTransport {
  /**
   * Sends one message's text.
   */
  send(message: string): void;
  /**
   * Calls `listener` with each message's text as it arrives.
   */
  listen(listener: (message: string) => void): void;
  /**
   * Closes the connection.
   */
  close(): void;
}

/**
 * One request waiting for its reply.
 */
interface Waiting {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * A DevTools session on one page: numbered requests, each answered once or refused by its
 * deadline.
 */
export class DevToolsSession {
  readonly #transport: DevToolsTransport;
  readonly #timeoutMs: number;
  readonly #waiting = new Map<number, Waiting>();
  #next = 0;
  #closed = false;
  #raw: ((raw: string) => void) | null = null;

  constructor(transport: DevToolsTransport, timeoutMs: number = REPLY_TIMEOUT_MS) {
    this.#transport = transport;
    this.#timeoutMs = timeoutMs;
    transport.listen((message) => this.#heard(message));
  }

  /**
   * Sends `method` with `params` and answers the reply's result. Throws an `IOError` when
   * DevTools refuses it, a `TimeoutError` when no reply comes in time, and an
   * `InvalidOperationError` once the session is closed.
   */
  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.#closed) {
      return Promise.reject(
        new InvalidOperationError({ message: "the DevTools session is closed" }),
      );
    }
    this.#next += 1;
    const id = this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new TimeoutError({ message: `DevTools did not answer ${method} in time` }));
      }, this.#timeoutMs);
      this.#waiting.set(id, { resolve, reject, timer });
      this.#transport.send(JSON.stringify({ id, method, params }));
    });
  }

  /**
   * Hands every message as it came, before it is read, to `listener` (or none, with null): what a
   * diagnostic run uses to keep a trace's events, which are too many to read one by one.
   */
  listenRaw(listener: ((raw: string) => void) | null): void {
    this.#raw = listener;
  }

  /**
   * Closes the session: every request still waiting is refused.
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const waiting of this.#waiting.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new InvalidOperationError({ message: "the DevTools session closed" }));
    }
    this.#waiting.clear();
    this.#transport.close();
  }

  #heard(raw: string): void {
    this.#raw?.(raw);
    const message = checkJson(DEVTOOLS_MESSAGE, raw, "devtools");
    // An event, a message that is not one, or a reply to nothing waiting is not an answer.
    if (!message.ok || message.value.id === undefined) return;
    const waiting = this.#waiting.get(message.value.id);
    if (waiting === undefined) return;
    this.#waiting.delete(message.value.id);
    clearTimeout(waiting.timer);
    if (message.value.error !== undefined) {
      waiting.reject(new IOError({ message: `DevTools refused: ${message.value.error.message}` }));
    } else waiting.resolve(message.value.result);
  }
}

/**
 * Lists the targets on `port` and answers the app's page. Throws a `NotFoundError` when the
 * app has no page yet and a `FormatError` when the list is not one.
 */
export async function findAppPage(port: number): Promise<Target> {
  const response = await fetch(`http://127.0.0.1:${port}/json`);
  const listed = check(TARGETS, await response.json(), "targets");
  if (!listed.ok) {
    throw new FormatError({
      message: `DevTools listed ${listed.problem.path}: ${listed.problem.message}`,
    });
  }
  const page = appPage(listed.value);
  if (page === null) throw new NotFoundError({ message: "the app's page is not open yet" });
  return page;
}

/**
 * Opens a WebSocket to `url` and answers a transport over it once it is open.
 */
export function openWebSocket(url: string): Promise<DevToolsTransport> {
  const socket = new WebSocket(url);
  return new Promise((resolve, reject) => {
    socket.onerror = () => reject(new IOError({ message: `could not reach DevTools at ${url}` }));
    socket.onopen = () =>
      resolve({
        send: (message) => socket.send(message),
        listen: (listener) => {
          socket.onmessage = (event) => {
            if (typeof event.data === "string") listener(event.data);
          };
        },
        close: () => socket.close(),
      });
  });
}
