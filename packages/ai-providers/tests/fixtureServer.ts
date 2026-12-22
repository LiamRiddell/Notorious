/**
 * @module
 * A local server for the contract tests: it serves the recorded fixtures in `fixtures/` the way an
 * Ollama, LM Studio, OpenRouter, OpenAI or Anthropic server answers, records every request it
 * gets, and can be told to be slow, to stall, to answer with a page or to redirect. It listens on
 * 127.0.0.1 only. No test uses a live key or a live service.
 *
 * The fixtures are shaped after each vendor's documented streaming format and its known quirks
 * (Ollama ends a tool call with `finish_reason: "stop"`; LM Studio sends the call's name before
 * its arguments; OpenRouter opens with a comment line). They were written from those formats, not
 * captured from a live run, and a capture replaces a file without changing a test.
 */

/**
 * One answer the server gives.
 */
export interface FixtureAnswer {
  readonly status?: number;
  readonly contentType: string;
  /**
   * The whole body, or the text split into pieces `pieceSize` characters long.
   */
  readonly body: string;
  readonly pieceSize?: number;
  /**
   * Wait this long before the headers.
   */
  readonly headersDelayMilliseconds?: number;
  /**
   * Wait this long between pieces.
   */
  readonly pieceDelayMilliseconds?: number;
  /**
   * Send the first `stallAfterPieces` pieces and then say nothing, never ending.
   */
  readonly stallAfterPieces?: number;
  /**
   * Send the first `dropAfterPieces` pieces and then drop the connection, as a server that goes away
   * or a network that fails does.
   */
  readonly dropAfterPieces?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * What the server saw of one request.
 */
export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * A running fixture server.
 */
export interface FixtureServer {
  readonly port: number;
  /**
   * `http://127.0.0.1:<port>/v1`, the address a model entry holds.
   */
  readonly address: string;
  readonly requests: RecordedRequest[];
  close(): Promise<void>;
}

/**
 * The text of a recorded fixture.
 */
export function fixtureText(name: string): Promise<string> {
  return Deno.readTextFile(new URL(`../fixtures/${name}`, import.meta.url));
}

/**
 * The answer for a fixture file, with its content type read from the extension.
 */
export async function fixtureAnswer(
  name: string,
  rest: Partial<FixtureAnswer> = {},
): Promise<FixtureAnswer> {
  const contentType = name.endsWith(".sse")
    ? "text/event-stream"
    : name.endsWith(".html")
    ? "text/html"
    : "application/json";
  return { contentType, body: await fixtureText(name), ...rest };
}

/**
 * Pieces of `text`, `size` characters each, or one piece.
 */
function piecesOf(text: string, size: number | undefined): string[] {
  if (size === undefined || size <= 0) return [text];
  const pieces: string[] = [];
  for (let at = 0; at < text.length; at += size) pieces.push(text.slice(at, at + size));
  return pieces;
}

/**
 * Waits `milliseconds`.
 */
function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Settles when the server is closed, so a stalled reply does not outlive its test.
 */
function untilClosed(closed: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (closed.aborted) resolve();
    else closed.addEventListener("abort", () => resolve(), { once: true });
  });
}

/**
 * The response for an answer: its pieces streamed with the delays it asks for.
 */
function responseOf(answer: FixtureAnswer, closed: AbortSignal): Response {
  const encoder = new TextEncoder();
  const pieces = piecesOf(answer.body, answer.pieceSize);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let index = 0; index < pieces.length; index += 1) {
        if (closed.aborted) return;
        if (answer.stallAfterPieces === index) return await untilClosed(closed);
        if (answer.dropAfterPieces === index) {
          // An error discards what is queued, so the reader gets the pieces sent first.
          await pause(50);
          return controller.error(new Error("dropped"));
        }
        if (index > 0 && answer.pieceDelayMilliseconds !== undefined) {
          await pause(answer.pieceDelayMilliseconds);
        }
        controller.enqueue(encoder.encode(pieces[index] ?? ""));
      }
      if (answer.stallAfterPieces === pieces.length) return await untilClosed(closed);
      controller.close();
    },
  });
  return new Response(stream, {
    status: answer.status ?? 200,
    headers: { "content-type": answer.contentType, ...answer.headers },
  });
}

/**
 * Starts a server on a free loopback port. `answer` is asked for each request, with the requests
 * seen so far counting this one last.
 */
export function startFixtureServer(
  answer: (request: RecordedRequest, number: number) => FixtureAnswer | Promise<FixtureAnswer>,
): FixtureServer {
  // The server keeps what it saw, then answers from the script the test gave it.
  const requests: RecordedRequest[] = [];
  const stopped = new AbortController();
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (request) => {
    const recorded: RecordedRequest = {
      method: request.method,
      path: new URL(request.url).pathname,
      headers: Object.fromEntries(request.headers.entries()),
      body: await request.text(),
    };
    requests.push(recorded);
    const chosen = await answer(recorded, requests.length);
    if (chosen.headersDelayMilliseconds !== undefined) await pause(chosen.headersDelayMilliseconds);
    return responseOf(chosen, stopped.signal);
  });
  const port = server.addr.port;
  return {
    port,
    address: `http://127.0.0.1:${port}/v1`,
    requests,
    async close() {
      stopped.abort();
      await server.shutdown();
    },
  };
}
