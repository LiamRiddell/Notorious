/**
 * @module
 * The page's requests that change something and have not been answered yet, kept where they
 * outlive a reload (the window's session storage), so a page reloaded in the middle of an edit
 * sends each again with the same id and the core answers it once (#269). The core remembers
 * the answers to the page's last 1,000 such requests by id, so the edit is never made twice.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Store as Session storage
 *   participant Core
 *   Page->>Store: keep request 7, board.run
 *   Page->>Core: request 7, board.run
 *   Note over Page: the window reloads before the reply
 *   Page->>Store: read the requests kept
 *   Page->>Core: request 7 again
 *   Core-->>Page: the first answer, the edit made once
 *   Page->>Store: forget request 7
 * ```
 */
import {
  check,
  dictionary,
  fieldsOf,
  list,
  number,
  text,
  unknownValue,
} from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * Where the requests are kept: the window's session storage, or a test's memory.
 */
export interface RequestStore {
  read(): string | null;
  write(value: string | null): void;
}

/**
 * The most requests kept at once; past it the oldest is dropped, so a page that cannot reach
 * the core does not grow its storage without end.
 */
export const MAX_PENDING_REQUESTS = 100;

/**
 * The session storage key the requests are kept under.
 */
export const PENDING_KEY = "notorious.pendingRequests";

/**
 * One request kept until it is answered.
 */
export interface PendingRequest {
  readonly id: number;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

const KEPT = list(
  fieldsOf({
    id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
    method: text({ max: 64 }),
    params: dictionary(unknownValue(), { max: 64 }),
  }),
  { max: MAX_PENDING_REQUESTS },
);

/**
 * The window's session storage as a request store, or null where there is none (a test, a
 * page whose storage is blocked).
 */
export function sessionRequestStore(scope: unknown): RequestStore | null {
  try {
    const storage: unknown = typeof scope === "object" && scope !== null
      ? Reflect.get(scope, "sessionStorage")
      : undefined;
    if (typeof storage !== "object" || storage === null) return null;
    const getItem: unknown = Reflect.get(storage, "getItem");
    const setItem: unknown = Reflect.get(storage, "setItem");
    const removeItem: unknown = Reflect.get(storage, "removeItem");
    if (typeof getItem !== "function" || typeof setItem !== "function") return null;
    if (typeof removeItem !== "function") return null;
    return {
      read: () => {
        const value: unknown = Reflect.apply(getItem, storage, [PENDING_KEY]);
        return typeof value === "string" ? value : null;
      },
      write: (value) => {
        if (value === null) Reflect.apply(removeItem, storage, [PENDING_KEY]);
        else Reflect.apply(setItem, storage, [PENDING_KEY, value]);
      },
    };
  } catch (error) {
    // A page with storage blocked throws a DOMException when it is read: nothing is kept.
    ignoreExpected(error, DOMException);
    return null;
  }
}

/**
 * The requests not yet answered, in the order they were sent.
 */
export class PendingRequests {
  readonly #store: RequestStore | null;
  readonly #requests = new Map<number, PendingRequest>();

  /**
   * Reads what an earlier load of the page left; anything malformed or hostile is dropped.
   */
  constructor(store: RequestStore | null) {
    this.#store = store;
    let raw: unknown = null;
    try {
      const text = store?.read() ?? null;
      raw = text === null ? null : JSON.parse(text);
    } catch (error) {
      // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): nothing
      // was left.
      ignoreExpected(error, DOMException, SyntaxError);
      raw = null;
    }
    const read = check(KEPT, raw);
    if (!read.ok) return;
    for (const request of read.value) this.#requests.set(request.id, request);
  }

  /**
   * The requests an earlier load of the page sent and never heard back about.
   */
  get waiting(): readonly PendingRequest[] {
    return [...this.#requests.values()];
  }

  /**
   * Keeps a request until it is answered.
   */
  keep(request: PendingRequest): void {
    this.#requests.set(request.id, request);
    while (this.#requests.size > MAX_PENDING_REQUESTS) {
      const oldest = this.#requests.keys().next();
      if (oldest.done === true) break;
      this.#requests.delete(oldest.value);
    }
    this.#save();
  }

  /**
   * Forgets a request once it is answered, whatever the answer.
   */
  forget(id: number): void {
    if (this.#requests.delete(id)) this.#save();
  }

  #save(): void {
    try {
      this.#store?.write(this.#requests.size === 0 ? null : JSON.stringify(this.waiting));
    } catch (error) {
      // Storage full or blocked: the request still runs, it just does not outlive a reload.
      ignoreExpected(error, DOMException);
    }
  }
}
