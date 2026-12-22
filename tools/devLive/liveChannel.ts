/**
 * @module
 * The push channel from the development server to its tabs: one server-sent events connection for
 * each tab, no polling. A message reaches every open tab as it happens; a tab that connects (or
 * reconnects after the server restarted or its network dropped) is first told the build served
 * and the error showing, so it never misses a change.
 *
 * ```mermaid
 * flowchart LR
 *   Watcher[Build watcher] -->|status file, bundle| Server[page:dev]
 *   Server --> Channel[LiveChannel]
 *   Channel -->|SSE| TabA[Tab A]
 *   Channel -->|SSE| TabB[Tab B]
 * ```
 */
import { check } from "@notorious/validation";
import { ArgumentError, ignoreExpected } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type LiveEvent, liveEventSchema } from "./events.ts";

/**
 * How many messages a slow tab may have waiting before it is let go. It reconnects and is told the
 * state afresh, so a flood of changes never grows the server's memory.
 */
export const MAX_QUEUED_MESSAGES = 64;

/**
 * How long the channel stays quiet before it sends a comment line, so a closed tab is noticed.
 */
export const HEARTBEAT_MS = 15_000;

/**
 * The most tabs connected at once; past it the oldest connection is let go.
 */
export const MAX_CONNECTIONS = 32;

/**
 * The text of one server-sent event for `event`.
 */
export function eventText(event: LiveEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * The tabs connected to the development server, and the state a new tab is told.
 */
export class LiveChannel {
  readonly #encoder = new TextEncoder();
  readonly #clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  #build: string;
  #error: string | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(build: string) {
    this.#build = build;
  }

  /**
   * How many tabs are connected.
   */
  get size(): number {
    return this.#clients.size;
  }

  /**
   * The error showing now, or null.
   */
  get error(): string | null {
    return this.#error;
  }

  /**
   * Sends `event` to every tab. A message that is not one the schema allows is refused and
   * logged, and the state later tabs are told follows the messages that were sent.
   */
  publish(event: LiveEvent): void {
    const checked = check(liveEventSchema, event, "live event");
    if (!checked.ok) {
      loggedFallback(new ArgumentError({ message: checked.problem.message }), undefined, "shell");
      return;
    }
    if (event.kind === "reload" && event.build !== undefined) this.#build = event.build;
    if (event.kind === "error") this.#error = event.message ?? "The build failed.";
    if (event.kind === "clear" || event.kind === "reload") this.#error = null;
    const bytes = this.#encoder.encode(eventText(event));
    for (const client of [...this.#clients]) this.#send(client, bytes);
  }

  /**
   * Answers a tab's request for the stream: a response that stays open and carries each message.
   */
  connect(): Response {
    let mine: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        // A new tab joins; past the cap the oldest connection makes room, and the new tab is told
        // the state first so it never misses a change.
        mine = controller;
        while (this.#clients.size >= MAX_CONNECTIONS) {
          this.#letGo(this.#clients.values().next().value);
        }
        this.#clients.add(controller);
        const hello = { kind: "hello" as const, build: this.#build };
        const state = this.#error === null ? hello : { ...hello, message: this.#error };
        controller.enqueue(this.#encoder.encode(`retry: 1000\n${eventText(state)}`));
        this.#beat();
      },
      cancel: () => {
        if (mine !== undefined) this.#clients.delete(mine);
      },
    }, new CountQueuingStrategy({ highWaterMark: MAX_QUEUED_MESSAGES }));
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      },
    });
  }

  /**
   * Lets every tab go and stops the heartbeat.
   */
  close(): void {
    for (const client of [...this.#clients]) this.#letGo(client);
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #send(client: ReadableStreamDefaultController<Uint8Array>, bytes: Uint8Array): void {
    if (client.desiredSize !== null && client.desiredSize <= 0) {
      this.#letGo(client);
      return;
    }
    try {
      client.enqueue(bytes);
    } catch (error) {
      // A tab that closed between the check and the write; nothing else is expected.
      ignoreExpected(error, TypeError);
      this.#clients.delete(client);
    }
  }

  #letGo(client: ReadableStreamDefaultController<Uint8Array> | undefined): void {
    if (client === undefined) return;
    this.#clients.delete(client);
    try {
      client.close();
    } catch (error) {
      ignoreExpected(error, TypeError);
    }
  }

  #beat(): void {
    if (this.#timer !== undefined) return;
    const comment = this.#encoder.encode(": still here\n\n");
    this.#timer = setInterval(() => {
      for (const client of [...this.#clients]) this.#send(client, comment);
    }, HEARTBEAT_MS);
    Deno.unrefTimer(this.#timer);
  }
}
