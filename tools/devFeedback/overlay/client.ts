/// <reference lib="dom" />
/**
 * @module
 * The overlay's side of the transport (ADR-0562): posts a comment, asks to reopen or dismiss, reads
 * the list, and listens for changes. It never throws to its caller on a network failure: every
 * method answers a result that says the server is not there, so the overlay shows a calm note and
 * carries on. What the server sends is read through the same schemas the server wrote it with.
 */
import { check } from "@notorious/validation";
import {
  type ChangeSummary,
  changeSummarySchema,
  type FeedbackCapture,
  type FeedbackView,
  viewListSchema,
} from "../schema.ts";
import { type VariationSet, variationSetSchema } from "../variationSet.ts";

/**
 * Where the server is and the token to send, read from the overlay script's own address.
 */
export interface OverlayConfig {
  readonly origin: string;
  readonly token: string;
}

/**
 * The result of a call: its value, or a short reason in plain words.
 */
export type Outcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly reason: string };

/**
 * What the server tells a listening page.
 */
export type Signal =
  | { readonly type: "hello" }
  | { readonly type: "changed" }
  | { readonly type: "fixed"; readonly id: string };

/**
 * What the overlay needs of a transport, so a story can stand in a fake.
 */
export interface FeedbackTransport {
  list(): Promise<Outcome<FeedbackView[]>>;
  submit(capture: FeedbackCapture): Promise<Outcome<string>>;
  act(id: string, action: "reopen" | "dismiss" | "stop"): Promise<Outcome<null>>;
  /**
   * What became of the agent's change in a thread: none, ready to commit or revert, committed or
   * reverted.
   */
  change(id: string): Promise<Outcome<ChangeSummary>>;
  /**
   * Commits the thread's files (`done`) or puts them back as they were (`revert`). A refusal comes
   * back as plain words in `reason`.
   */
  conclude(id: string, action: "done" | "revert"): Promise<Outcome<null>>;
  /**
   * Sends a free message to the agent that names no element.
   */
  message(text: string): Promise<Outcome<string>>;
  /**
   * Adds the owner's reply to an item's thread.
   */
  reply(id: string, text: string): Promise<Outcome<string>>;
  /**
   * Reads a design thread's variations (ADR-0639), of round `round` or the newest; absent from a
   * transport that holds none.
   */
  variations?(id: string, round?: number): Promise<Outcome<VariationSet>>;
  /**
   * Picks the variation named by `variation`, its own id as the thread served it (the id names its
   * round, so a pick from an earlier round needs nothing more); the dev loop then writes it into
   * the source as a thread run.
   */
  pickVariation?(id: string, variation: string): Promise<Outcome<null>>;
  /**
   * Asks for a new round made from the look named by `variation` (an id as served; place 0 is the
   * original) and the owner's `note`. The rounds before it are kept.
   */
  reviseVariations?(
    id: string,
    revise: { readonly variation: string; readonly note: string },
  ): Promise<Outcome<null>>;
  /**
   * Ends design mode for a thread and sets it aside.
   */
  discardVariations?(id: string): Promise<Outcome<null>>;
  /**
   * Keeps a picture in an item's thread; absent from a transport that holds none.
   */
  uploadPicture?(id: string, picture: PictureToSend): Promise<Outcome<string>>;
  /**
   * Reads a picture of an item's thread; absent from a transport that holds none.
   */
  loadPicture?(id: string, imageId: string): Promise<Outcome<Blob>>;
  /**
   * Calls `onSignal` for each signal and `onState` with false when the server cannot be reached
   * and true when it can; answers the function that stops listening.
   */
  listen(onSignal: (signal: Signal) => void, onState: (online: boolean) => void): () => void;
}

/**
 * A picture on its way to the server: what it is for, its words and the PNG, JPEG or WebP.
 */
export interface PictureToSend {
  readonly role: "picked" | "before" | "after" | "attached";
  readonly alt: string;
  readonly blob: Blob;
}

/**
 * Reads the overlay's configuration from the address of the script that loaded it, or null when
 * the address does not name a loopback server and a token.
 */
export function readConfig(address: string): OverlayConfig | null {
  try {
    const url = new URL(address);
    const token = url.searchParams.get("token");
    const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1";
    return loopback && token !== null && /^[0-9a-f]{32,128}$/.test(token)
      ? { origin: url.origin, token }
      : null;
  } catch (error) {
    // An address that is not a URL (a blob or an empty string) names no server.
    if (!(error instanceof TypeError)) throw error;
    return null;
  }
}

/**
 * Reads a signal the server sent as an event's data, or null when it is none.
 */
export function readSignal(data: unknown): Signal | null {
  if (typeof data !== "string" || data.length > 500) return null;
  try {
    const value: unknown = JSON.parse(data);
    if (typeof value !== "object" || value === null) return null;
    const type: unknown = Reflect.get(value, "type");
    if (type === "hello" || type === "changed") return { type };
    const id: unknown = Reflect.get(value, "id");
    return type === "fixed" && typeof id === "string" && id.length < 40 ? { type, id } : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

/**
 * The transport that talks to the feedback server over `fetch` and server-sent events.
 */
export class HttpTransport implements FeedbackTransport {
  readonly #config: OverlayConfig;

  constructor(config: OverlayConfig) {
    this.#config = config;
  }

  async list(): Promise<Outcome<FeedbackView[]>> {
    const answer = await this.#call("GET", "/items");
    if (!answer.ok) return answer;
    const read = check(viewListSchema, answer.value, "list");
    return read.ok
      ? { ok: true, value: read.value.items }
      : { ok: false, reason: "the server sent a list this page cannot read" };
  }

  async submit(capture: FeedbackCapture): Promise<Outcome<string>> {
    return this.#createdId(await this.#call("POST", "/items", capture));
  }

  async message(text: string): Promise<Outcome<string>> {
    return this.#createdId(await this.#call("POST", "/messages", { text }));
  }

  async reply(id: string, text: string): Promise<Outcome<string>> {
    const path = `/items/${encodeURIComponent(id)}/reply`;
    return this.#createdId(await this.#call("POST", path, { text }));
  }

  async uploadPicture(id: string, picture: PictureToSend): Promise<Outcome<string>> {
    const query = new URLSearchParams({ role: picture.role, alt: picture.alt });
    const path = `/items/${encodeURIComponent(id)}/images?${query}`;
    return this.#createdId(await this.#call("POST", path, picture.blob));
  }

  async loadPicture(id: string, imageId: string): Promise<Outcome<Blob>> {
    const path = `/items/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`;
    try {
      const response = await fetch(`${this.#config.origin}${path}`, {
        headers: { "x-feedback-token": this.#config.token },
      });
      return response.ok
        ? { ok: true, value: await response.blob() }
        : { ok: false, reason: "the server has no such picture" };
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return { ok: false, reason: "the feedback server is not reachable" };
    }
  }

  async variations(id: string, round?: number): Promise<Outcome<VariationSet>> {
    const asked = round === undefined ? "" : `?round=${round}`;
    const answer = await this.#call("GET", `/items/${encodeURIComponent(id)}/variations${asked}`);
    if (!answer.ok) return answer;
    const read = check(variationSetSchema, answer.value, "variations");
    return read.ok
      ? { ok: true, value: read.value }
      : { ok: false, reason: "the server sent variations this page cannot read" };
  }

  async pickVariation(id: string, variation: string): Promise<Outcome<null>> {
    const path = `/items/${encodeURIComponent(id)}/variations/pick`;
    const answer = await this.#call("POST", path, { variation });
    return answer.ok ? { ok: true, value: null } : answer;
  }

  async reviseVariations(
    id: string,
    revise: { readonly variation: string; readonly note: string },
  ): Promise<Outcome<null>> {
    const path = `/items/${encodeURIComponent(id)}/variations/revise`;
    const answer = await this.#call("POST", path, revise);
    return answer.ok ? { ok: true, value: null } : answer;
  }

  async discardVariations(id: string): Promise<Outcome<null>> {
    const answer = await this.#call(
      "POST",
      `/items/${encodeURIComponent(id)}/variations/discard`,
      {},
    );
    return answer.ok ? { ok: true, value: null } : answer;
  }

  #createdId(answer: Outcome<unknown>): Outcome<string> {
    if (!answer.ok) return answer;
    const id: unknown = typeof answer.value === "object" && answer.value !== null
      ? Reflect.get(answer.value, "id")
      : undefined;
    return typeof id === "string"
      ? { ok: true, value: id }
      : { ok: false, reason: "no id came back" };
  }

  async change(id: string): Promise<Outcome<ChangeSummary>> {
    const answer = await this.#call("GET", `/items/${encodeURIComponent(id)}/change`);
    if (!answer.ok) return answer;
    const read = check(changeSummarySchema, answer.value, "change");
    return read.ok
      ? { ok: true, value: read.value }
      : { ok: false, reason: "the server sent a change this page cannot read" };
  }

  async conclude(id: string, action: "done" | "revert"): Promise<Outcome<null>> {
    const answer = await this.#call("POST", `/items/${encodeURIComponent(id)}/${action}`, {});
    return answer.ok ? { ok: true, value: null } : answer;
  }

  async act(id: string, action: "reopen" | "dismiss" | "stop"): Promise<Outcome<null>> {
    const answer = await this.#call("POST", `/items/${encodeURIComponent(id)}/${action}`, {});
    return answer.ok ? { ok: true, value: null } : answer;
  }

  listen(onSignal: (signal: Signal) => void, onState: (online: boolean) => void): () => void {
    const url = `${this.#config.origin}/events?token=${this.#config.token}`;
    const source = new EventSource(url);
    source.onopen = () => onState(true);
    source.onerror = () => onState(false);
    source.onmessage = (event: MessageEvent) => {
      const signal = readSignal(event.data);
      if (signal !== null) onSignal(signal);
    };
    return () => source.close();
  }

  async #call(method: "GET" | "POST", path: string, body?: unknown): Promise<Outcome<unknown>> {
    try {
      const picture = body instanceof Blob;
      const response = await fetch(`${this.#config.origin}${path}`, {
        method,
        headers: {
          "x-feedback-token": this.#config.token,
          "content-type": picture ? body.type : "application/json",
        },
        ...(body === undefined ? {} : { body: picture ? body : JSON.stringify(body) }),
      });
      const value: unknown = await response.json();
      if (response.ok) return { ok: true, value };
      const reason = typeof value === "object" && value !== null
        ? Reflect.get(value, "error")
        : null;
      return {
        ok: false,
        reason: typeof reason === "string" ? reason.slice(0, 300) : "the server refused",
      };
    } catch (error) {
      // The server is stopped (a TypeError from fetch) or sent no JSON (a SyntaxError).
      if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error;
      return { ok: false, reason: "the feedback server is not reachable" };
    }
  }
}
