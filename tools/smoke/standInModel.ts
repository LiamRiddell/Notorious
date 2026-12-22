/**
 * @module
 * A stand-in for a model server, for the chat stream run on the built app (#3178): an OpenAI-style
 * server on 127.0.0.1 that lists one model and answers a chat completion with a reply that streams
 * a piece at a time (`replyPieces`, one every `PIECE_DELAY_MS`), then ends. It needs no key, keeps
 * what it was asked (the number of streamed turns, never the question's text) and what it has
 * sent, so the run can tell that a reply was still streaming when it read. It answers nothing but
 * `GET /v1/models` and `POST /v1/chat/completions`, with a request body of at most 1 MB.
 *
 * ```mermaid
 * flowchart LR
 *   Models["GET /v1/models"] --> List["one model: smoke-stand-in"]
 *   Turn["POST /v1/chat/completions"] --> Read["read: stream, model"]
 *   Read --> Pieces["a data line per piece, 200 ms apart"] --> Done["finish, usage, [DONE]"]
 * ```
 */
import { checkJson, fieldsOf, optional, text, unknownValue } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { PIECE_DELAY_MS, replyPieces, STAND_IN_MODEL } from "./chatStreamPlan.ts";

/**
 * The most a request body may hold, in characters; a larger one is answered with 413.
 */
export const MAX_REQUEST_CHARACTERS = 1_000_000;

/**
 * What the server was asked, and how far its reply has got.
 */
export interface StandIn {
  /**
   * `http://127.0.0.1:<port>/v1`, the address the provider is set up with.
   */
  readonly address: string;
  /**
   * How many chat completions were asked for, and how many of them asked to stream.
   */
  readonly asked: () => { readonly turns: number; readonly streamed: number };
  /**
   * Whether a reply has started and not ended: the stand-in is sending pieces now.
   */
  readonly streaming: () => boolean;
  /**
   * Whether a reply was sent to its last piece.
   */
  readonly finished: () => boolean;
  /**
   * How many pieces of the reply have been sent so far.
   */
  readonly sent: () => number;
  /**
   * Stops the server, ending a reply that is still being sent.
   */
  close(): Promise<void>;
}

/**
 * The fields of a chat completion request the stand-in reads.
 */
const REQUEST = fieldsOf({ stream: optional(unknownValue()), model: optional(text({ max: 200 })) });

/**
 * One server-sent event line carrying a piece, as an OpenAI-style server writes it.
 */
export function pieceLine(piece: string | null, finish: boolean): string {
  const delta = piece === null ? {} : { content: piece };
  const chunk = {
    id: "chatcmpl-smoke",
    object: "chat.completion.chunk",
    created: 1_764_720_000,
    model: STAND_IN_MODEL,
    choices: [{ index: 0, delta, finish_reason: finish ? "stop" : null }],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

/**
 * The line that closes a stream: the usage, then `[DONE]`.
 */
export function endLines(): string {
  const usage = {
    id: "chatcmpl-smoke",
    object: "chat.completion.chunk",
    created: 1_764_720_000,
    model: STAND_IN_MODEL,
    choices: [],
    usage: { prompt_tokens: 20, completion_tokens: 80, total_tokens: 100 },
  };
  return `data: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`;
}

/**
 * The body of `GET /v1/models`.
 */
export function modelListBody(): string {
  return JSON.stringify({ object: "list", data: [{ id: STAND_IN_MODEL, object: "model" }] });
}

/**
 * Waits `ms` milliseconds, or less when `closed` aborts.
 */
function pause(ms: number, closed: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    closed.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/**
 * The request's body as text, or null when it is larger than `MAX_REQUEST_CHARACTERS`: a declared
 * length over the cap is refused before anything is read, and a body without one (or one that
 * lies) is read chunk by chunk and given up on as soon as it passes the cap.
 */
export async function boundedBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_REQUEST_CHARACTERS) return null;
  if (request.body === null) return "";
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of request.body) {
    text += decoder.decode(chunk, { stream: true });
    // Leaving the loop cancels the rest of the body.
    if (text.length > MAX_REQUEST_CHARACTERS) return null;
  }
  return text + decoder.decode();
}

/**
 * What the server counts and where its reply is.
 */
interface StandInState {
  turns: number;
  streamed: number;
  streaming: boolean;
  finished: boolean;
  sent: number;
}

/**
 * The streamed response: a reply that starts at once and goes on a piece at a time, `pieceDelayMs`
 * apart, until its last piece or until `stopped` aborts.
 */
function streamResponse(
  state: StandInState,
  pieceDelayMs: number,
  stopped: AbortSignal,
): Response {
  const encoder = new TextEncoder();
  state.streaming = true;
  // The reply is over for the reader when the client cancels or the server closes, so the flag
  // never stays true for a reply nobody is receiving.
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      canceled = true;
      state.streaming = false;
    },
    async start(controller) {
      controller.enqueue(encoder.encode(pieceLine("", false)));
      for (const piece of replyPieces()) {
        if (stopped.aborted || canceled) {
          state.streaming = false;
          return;
        }
        controller.enqueue(encoder.encode(pieceLine(piece, false)));
        state.sent += 1;
        await pause(pieceDelayMs, stopped);
      }
      if (stopped.aborted || canceled) {
        state.streaming = false;
        return;
      }
      controller.enqueue(encoder.encode(pieceLine(null, true) + endLines()));
      state.streaming = false;
      state.finished = true;
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * Starts the stand-in on a free port of 127.0.0.1, sending a piece every `pieceDelayMs` (a test
 * shortens it). A server that cannot start throws an `InvalidOperationError`.
 */
export function startStandIn(pieceDelayMs: number = PIECE_DELAY_MS): StandIn {
  const stopped = new AbortController();
  const state: StandInState = { turns: 0, streamed: 0, streaming: false, finished: false, sent: 0 };
  const handle = async (request: Request): Promise<Response> => {
    // Only two requests are served; everything else, and a body too large, is refused.
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/v1/models") {
      return new Response(modelListBody(), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST" || path !== "/v1/chat/completions") {
      return new Response("not found", { status: 404 });
    }
    const body = await boundedBody(request);
    if (body === null) return new Response("too large", { status: 413 });
    state.turns += 1;
    const read = checkJson(REQUEST, body);
    if (read.ok && read.value.stream === true) state.streamed += 1;
    return streamResponse(state, pieceDelayMs, stopped.signal);
  };
  try {
    const server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, signal: stopped.signal, onListen: () => {} },
      handle,
    );
    return {
      address: `http://127.0.0.1:${server.addr.port}/v1`,
      asked: () => ({ turns: state.turns, streamed: state.streamed }),
      streaming: () => state.streaming,
      finished: () => state.finished,
      sent: () => state.sent,
      async close() {
        stopped.abort();
        state.streaming = false;
        await server.finished;
      },
    };
  } catch (error) {
    throw new InvalidOperationError({
      message: "the stand-in model server could not start",
      cause: error,
    });
  }
}
