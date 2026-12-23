/**
 * @module
 * The gateway's Streamable HTTP endpoint: `/mcp` on 127.0.0.1, as MCP clients expect. A POST
 * carries one JSON-RPC message and is answered with one JSON response; a GET opens a stream
 * of server-sent events for the session's notifications; a DELETE ends the session. Each
 * notification is numbered as the stream's event id, so an agent whose stream dropped opens it
 * again with `Last-Event-ID` and is sent what it missed (#269).
 *
 * Only this computer can reach it, and the checks below keep a web page from reaching it
 * through the person's browser:
 *
 * - The Host header must name 127.0.0.1 or localhost at this port, so a page that rebinds its
 *   own domain to 127.0.0.1 is refused.
 * - A request from a page (it carries an Origin) is refused unless the page itself is on
 *   127.0.0.1 or localhost. No CORS headers are ever sent.
 * - Every request carries the agent's key as `Authorization: Bearer` when the access check asks
 *   for one (the app's does, ADR-0361), and a session answers only to the key that started it.
 *   A key the check refuses is answered 401 with the refusal's code and plain words, and a
 *   `WWW-Authenticate: Bearer` challenge that names no OAuth metadata (ADR-0672).
 * - A request that is not an `initialize` and names no session is answered 400, as the
 *   Streamable HTTP transport sets out (ADR-0672).
 */
import type { McpMode } from "@notorious/protocol";
import { delay } from "@notorious/common";
import { type Access, McpGateway, reportedClientName, type SessionAgent } from "./gateway.ts";
import { writerName } from "./agentNames.ts";
import { checkJson, unknownValue } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { errorResponse, ERRORS, readIncoming } from "./jsonRpc.ts";
import { readLastEventId } from "./notificationLog.ts";
import type { AgentSession } from "./session.ts";
import type { ThreadDecision, ThreadMove } from "./threadMove.ts";

/**
 * The path MCP clients post to.
 */
export const MCP_PATH = "/mcp";

/**
 * The port the gateway listens on unless told otherwise.
 */
export const DEFAULT_MCP_PORT = 47321;

/**
 * The largest request body the gateway reads.
 */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * The deepest a request body's arrays and objects may nest. Parsing, and building a write's
 * retry key, cost far more than the body's size when it nests deeply, and no message an agent
 * sends needs more than a handful of levels (#795).
 */
export const MAX_BODY_DEPTH = 64;

/**
 * How long a request's body may take to arrive, from when its headers did, before the request
 * is answered 408: a client that streams a body forever holds nothing open past it (#844).
 */
export const BODY_DEADLINE_MS = 30_000;

/**
 * How long closing the endpoint waits for the requests under way to be answered before it
 * drops their connections (#844).
 */
export const CLOSE_DEADLINE_MS = 2_000;

/**
 * How long closing lets the answers just sent leave their connections before it drops them.
 */
const SENT_FLUSH_MS = 10;

/**
 * How often an open event stream is sent a comment, so idle connections stay open.
 */
const KEEP_ALIVE_MS = 25_000;

/**
 * How sending an answer fails when the client went away first: the connection reset, aborted
 * or broken, or the HTTP layer giving up on it.
 */
const CLIENT_GONE_ERRORS = [
  Deno.errors.Http,
  Deno.errors.BrokenPipe,
  Deno.errors.ConnectionReset,
  Deno.errors.ConnectionAborted,
  Deno.errors.Interrupted,
];

/**
 * How often sessions unused for too long are ended, whether or not another agent connects
 * (#798).
 */
export const SWEEP_EVERY_MS = 60_000;

/**
 * Who a connecting agent says it is: the name its `initialize` reported, cleaned for showing.
 */
export interface AgentClient {
  readonly name: string;
}

/**
 * Why an access check refused a request, told to the client with 401: a code such as
 * `unknown_key` and a sentence that holds nothing of the key.
 */
export interface AccessRefused {
  readonly refused: string;
  readonly message: string;
}

/**
 * Decides who a request is from by its access token (null when it carried none) and the name
 * the agent reported: its name and scope, or a refusal (null refuses without saying why). It
 * may wait; the agent's `initialize` is held until then.
 */
export type AccessCheck = (
  token: string | null,
  client: AgentClient,
) => Access | AccessRefused | null | Promise<Access | AccessRefused | null>;

/**
 * What the HTTP endpoint needs.
 */
export interface HttpOptions {
  readonly gateway: McpGateway;
  readonly access: AccessCheck;
  /**
   * The port to listen on; 0 picks a free one.
   */
  readonly port?: number;
  readonly signal?: AbortSignal;
  /**
   * How long a request's body may take to arrive; BODY_DEADLINE_MS unless given.
   */
  readonly bodyDeadlineMs?: number;
  /**
   * How long closing waits for the requests under way; CLOSE_DEADLINE_MS unless given.
   */
  readonly closeDeadlineMs?: number;
}

/**
 * A running endpoint.
 */
export interface McpEndpoint {
  readonly port: number;
  readonly url: string;
  /**
   * Stops listening and ends every session. An agent still waiting to be let in is answered
   * 503 at once, and the requests under way are given CLOSE_DEADLINE_MS before their
   * connections are dropped, so closing never waits on the person or on a client (#844).
   */
  close(): Promise<void>;
  /**
   * Ends every session whose agent `revoked` picks, as the person revokes it, releasing its
   * locks and closing its event stream; its next request is told to initialize again (#841).
   * Answers how many sessions ended.
   */
  closeAgents(revoked: (agent: SessionAgent) => boolean): Promise<number>;
  /**
   * Moves an agent's sessions to an MCP mode, keeping them connected (ADR-0413).
   */
  setAgentMode(agent: string, mode: McpMode): number;
  /**
   * Moves every session working in `thread` to a new thread after the person decided it, so
   * their later work is a thread of its own (ADR-0173); answers what moved.
   */
  moveThread(thread: string, decision: ThreadDecision): Promise<ThreadMove>;
}

/**
 * A plain-text response.
 */
function plain(status: number, text: string): Response {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/**
 * A JSON response, 200 unless told another status.
 */
function json(
  value: unknown,
  headers: Record<string, string> = {},
  status = 200,
): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/**
 * The challenge every 401 carries: the Bearer scheme and the realm, and nothing that names
 * OAuth metadata. The key is made in the app and sent as a header, so there is no sign in page
 * for a client to find; a `resource_metadata` address would send OAuth capable clients to
 * discovery paths this endpoint does not serve (ADR-0672, RFC 6750 section 3, RFC 9110 section
 * 15.5.2).
 */
export const CHALLENGE = 'Bearer realm="Notorious"';

/**
 * What every path but the endpoint answers with 404. A client that was given no key goes looking for
 * a sign in at the well-known paths and `/register`, and some (Claude Code) print the answer's
 * words when it finds none, so the words say what to do instead (ADR-0672).
 */
export const NOT_THE_ENDPOINT =
  "this app has no sign in: send an agent key as Authorization: Bearer. " +
  "Add the agent in Notorious, Settings, Agents to get a key. The endpoint is /mcp.";

/**
 * The refusal codes that say the key itself is bad, which RFC 6750 section 3 calls an invalid
 * token. Every other refusal (no key, a vault that is not here) is not a fault of the key.
 */
const BAD_KEY_REFUSALS: readonly string[] = ["malformed_key", "unknown_key", "revoked_key"];

/**
 * The `WWW-Authenticate` value for a refusal: the plain challenge, with `error="invalid_token"`
 * added when the key was sent and is bad. It is built from fixed text and never from the refusal,
 * which may hold anything.
 */
export function challengeFor(refused: string | null): string {
  const bad = refused !== null && BAD_KEY_REFUSALS.includes(refused);
  return bad ? `${CHALLENGE}, error="invalid_token"` : CHALLENGE;
}

/**
 * A 401 for an agent that is not let in: the words for the person, and the challenge.
 */
function unauthorized(text: string, refused: string | null): Response {
  return new Response(text, {
    status: 401,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "www-authenticate": challengeFor(refused),
    },
  });
}

/**
 * The same answer with status 400: a body that cannot be read as a message is refused at the HTTP
 * level when it names no session, where the client has nothing yet to be answered inside.
 */
function badRequest(answer: Response): Response {
  return new Response(answer.body, { status: 400, headers: answer.headers });
}

/**
 * True when a Host or Origin names this computer.
 */
function isLocalHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

/**
 * The refusal for a request from outside this computer's own pages, or null to let it in.
 */
export function refuseOutsider(request: Request, port: number): Response | null {
  const host = request.headers.get("host");
  if (host === null || !["127.0.0.1", "localhost"].some((name) => host === `${name}:${port}`)) {
    return plain(403, "the Host must be 127.0.0.1 or localhost at this port");
  }
  const origin = request.headers.get("origin");
  if (origin !== null) {
    // An Origin that is not a URL has no host name, and is refused.
    const hostname = URL.parse(origin)?.hostname ?? "";
    if (!isLocalHost(hostname)) return plain(403, "pages from other sites may not connect");
  }
  return null;
}

/**
 * The access token a request carries, or null. The scheme's name is read in any case, as
 * RFC 9110 sets out, so a client or a person's settings that write `bearer` are let in.
 */
export function bearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header === null ? null : /^Bearer ([\x21-\x7e]{1,512})$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * Whether JSON text nests arrays and objects deeper than `most`, found by one pass over its
 * characters before it is parsed: brackets inside strings, escaped quotes included, are text.
 */
export function nestsDeeperThan(text: string, most: number): boolean {
  let depth = 0;
  let inString = false;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    // Inside a string only a closing quote matters, and a backslash hides the character after it.
    if (inString) {
      if (code === 0x5c) at++;
      else if (code === 0x22) inString = false;
      continue;
    }
    if (code === 0x22) inString = true;
    else if (code === 0x5b || code === 0x7b) {
      depth++;
      if (depth > most) return true;
    } else if ((code === 0x5d || code === 0x7d) && depth > 0) {
      // Closers past the openers never bank depth for later: the count stays at zero.
      depth--;
    }
  }
  return false;
}

/**
 * What `work` settles to, or null once `signal` aborts first, whichever comes first. The work
 * goes on; only the wait for it ends, so a caller is never held by something it no longer needs.
 */
export function untilAborted<Value>(
  work: Value | Promise<Value>,
  signal: AbortSignal,
): Promise<{ value: Value } | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const stop = () => resolve(null);
    signal.addEventListener("abort", stop, { once: true });
    Promise.resolve(work).then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve({ value });
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

/**
 * A request body's bytes, at most MAX_BODY_BYTES, or the refusal: 413 past the limit, 408 when
 * `stop` aborts first (its deadline passed, or the endpoint is closing).
 */
export async function readBytes(
  request: Request,
  stop: AbortSignal,
): Promise<Uint8Array | Response> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return plain(413, "the request is too large");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Read in pieces, so a body without a length that runs on is cut off at the limit, and one
  // that trickles in forever is cut off at the deadline.
  while (reader !== undefined) {
    const read = await untilAborted(reader.read(), stop);
    if (read === null) {
      // The body is given up on; a stream that fails as it is canceled is logged.
      reader.cancel().catch((error) => loggedFallback(error, undefined, "agent"));
      return plain(408, "the request body did not arrive in time");
    }
    if (read.value.done) break;
    size += read.value.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return plain(413, "the request is too large");
    }
    chunks.push(read.value.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * A request body read as JSON nesting at most MAX_BODY_DEPTH, or the error answer.
 */
export function parseBody(bytes: Uint8Array): { value: unknown } | Response {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // A fatal decoder throws a TypeError for bytes that are not UTF-8: such a body is no JSON.
    if (!(error instanceof TypeError)) throw error;
    return json(errorResponse(null, ERRORS.parse, "the body is not JSON"));
  }
  if (nestsDeeperThan(text, MAX_BODY_DEPTH)) {
    const deep = `the body nests deeper than ${MAX_BODY_DEPTH} levels`;
    return json(errorResponse(null, ERRORS.invalidRequest, deep));
  }
  const read = checkJson(unknownValue(), text);
  return read.ok
    ? { value: read.value }
    : json(errorResponse(null, ERRORS.parse, "the body is not JSON"));
}

/**
 * Waits until every one of `work` settles or `ms` pass, whichever comes first.
 */
export async function settledWithin(work: Iterable<Promise<unknown>>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
  await Promise.race([Promise.allSettled([...work]), late]);
  clearTimeout(timer);
}

/**
 * The answer to a request that arrives, or was waiting, as the endpoint closes.
 */
function closing(): Response {
  return plain(503, "the app is closing");
}

/**
 * The endpoint's state: the sessions' tokens and open event streams.
 */
class HttpEndpoint {
  readonly #gateway: McpGateway;
  readonly #access: AccessCheck;
  /**
   * The token each session was started with; a session answers only to it.
   */
  readonly #tokens = new Map<string, string | null>();
  /**
   * Ends each open event stream, by session.
   */
  readonly #streams = new Map<string, () => void>();
  /**
   * Writes one numbered notification to each open event stream, by session.
   */
  readonly #writers = new Map<string, (id: number, message: unknown) => void>();

  /**
   * Stops hearing of sessions that end.
   */
  readonly #stopListening: () => void;
  /**
   * Ends idle sessions every SWEEP_EVERY_MS.
   */
  readonly #sweeper: ReturnType<typeof setInterval>;
  /**
   * Aborted as the endpoint closes: every access check and body read still waiting ends.
   */
  readonly #closing = new AbortController();
  readonly #bodyDeadlineMs: number;

  constructor(gateway: McpGateway, access: AccessCheck, bodyDeadlineMs: number) {
    this.#gateway = gateway;
    this.#access = access;
    this.#bodyDeadlineMs = bodyDeadlineMs;
    // However a session ends, its token, stream and writer go with it (#798).
    this.#stopListening = gateway.onClosed((session) => this.#forget(session.id));
    this.#sweeper = setInterval(() => gateway.sweep(), SWEEP_EVERY_MS);
  }

  /**
   * Lets go of what the endpoint holds for a session that ended, ending its event stream.
   */
  #forget(id: string): void {
    this.#tokens.delete(id);
    this.#streams.get(id)?.();
    this.#writers.delete(id);
  }

  /**
   * A request's body as JSON, or the refusal: 408 when it does not arrive within the body
   * deadline, 503 when the endpoint closes while it is read (#844).
   */
  async #readBody(request: Request): Promise<{ value: unknown } | Response> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), this.#bodyDeadlineMs);
    const closed = () => stop.abort();
    this.#closing.signal.addEventListener("abort", closed, { once: true });
    try {
      const bytes = await readBytes(request, stop.signal);
      if (this.#closing.signal.aborted) return closing();
      return bytes instanceof Response ? bytes : parseBody(bytes);
    } finally {
      clearTimeout(timer);
      this.#closing.signal.removeEventListener("abort", closed);
    }
  }

  /**
   * Answers one request that has passed the Host and Origin checks.
   */
  async handle(request: Request): Promise<Response> {
    if (this.#closing.signal.aborted) return closing();
    if (new URL(request.url).pathname !== MCP_PATH) return plain(404, NOT_THE_ENDPOINT);
    const token = bearer(request);
    switch (request.method) {
      case "POST":
        return await this.#post(request, token);
      case "GET":
        return this.#stream(request, token);
      case "DELETE":
        return await this.#end(request, token);
      default:
        return plain(405, "use POST, GET or DELETE");
    }
  }

  /**
   * The session a request names, or the refusal: 400 without one, 404 for one that has
   * ended (the client starts again), 403 for one started with another token.
   */
  #sessionOf(request: Request, token: string | null): AgentSession | Response {
    const id = request.headers.get("mcp-session-id");
    if (id === null) return plain(400, "the Mcp-Session-Id header is missing");
    const session = this.#gateway.session(id);
    if (session === undefined) {
      return plain(404, "no such session: it ended, so connect again by sending initialize");
    }
    if (this.#tokens.get(session.id) !== token) {
      return plain(403, "this session belongs to another token");
    }
    return session;
  }

  /**
   * One JSON-RPC message: the one that starts a session, or one within a session.
   */
  async #post(request: Request, token: string | null): Promise<Response> {
    if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
      return plain(415, "send application/json");
    }
    if (!request.headers.has("mcp-session-id")) return await this.#start(request, token);
    // The session and its token are checked before the body is read, so a request that is
    // not a session's own costs nothing to refuse (#795).
    const session = this.#sessionOf(request, token);
    if (session instanceof Response) return session;
    const body = await this.#readBody(request);
    if (body instanceof Response) return body;
    const incoming = readIncoming(body.value);
    const handled = await this.#gateway.handle(session, incoming);
    const response = this.#gateway.forOutside(session, incoming, handled);
    return response === null ? new Response(null, { status: 202 }) : json(response);
  }

  /**
   * The message that starts a session: an `initialize`, the only one without a session. The
   * person is asked about the agent only once it is one and the gateway has room (#796).
   */
  async #start(request: Request, token: string | null): Promise<Response> {
    const body = await this.#readBody(request);
    // A message that cannot be read, with no session, is refused 400 like any other without one.
    if (body instanceof Response) return body.status === 200 ? badRequest(body) : body;
    const incoming = readIncoming(body.value);
    if (incoming.kind !== "request" || incoming.request.method !== "initialize") {
      const id = incoming.kind === "request" ? incoming.request.id : null;
      return json(errorResponse(id, ERRORS.invalidRequest, "initialize first"), {}, 400);
    }
    if (!this.#gateway.admits()) {
      const full = "the gateway holds no more sessions";
      return json(errorResponse(incoming.request.id, ERRORS.internal, full));
    }
    const client = { name: writerName(reportedClientName(incoming.request.params)) };
    // The wait for the person ends as the endpoint closes, so Quit is never held for an
    // answer nobody will give; an answer that comes as it closes starts no session (#844).
    const decided = await untilAborted(this.#access(token, client), this.#closing.signal);
    if (decided === null || this.#closing.signal.aborted) return closing();
    const allowed = decided.value;
    if (allowed === null) return unauthorized("this agent is not allowed to connect", null);
    if ("refused" in allowed) {
      return unauthorized(`${allowed.refused}: ${allowed.message}`, allowed.refused);
    }
    const { session, response } = this.#gateway.initialize(allowed, incoming.request);
    if (session === undefined) return json(response);
    this.#tokens.set(session.id, token);
    // Every notification is numbered and kept, and sent to the stream when one is open.
    this.#gateway.attach(session, (message) => {
      const id = session.sent.add(message);
      this.#writers.get(session.id)?.(id, message);
    });
    return json(response, { "mcp-session-id": session.id });
  }

  /**
   * Opens the session's event stream; a second stream for a session replaces the first.
   */
  #stream(request: Request, token: string | null): Response {
    const session = this.#sessionOf(request, token);
    if (session instanceof Response) return session;
    if (!(request.headers.get("accept") ?? "").includes("text/event-stream")) {
      return plain(406, "accept text/event-stream");
    }
    this.#streams.get(session.id)?.();
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    let write: ((id: number, message: unknown) => void) | undefined;
    // Stops the keep-alive and this stream's notifications, which are still numbered and kept.
    const stop = () => {
      clearInterval(timer);
      if (write !== undefined && this.#writers.get(session.id) === write) {
        this.#writers.delete(session.id);
        this.#gateway.streamClosed(session);
      }
      this.#streams.delete(session.id);
    };
    const resumeFrom = readLastEventId(request.headers.get("last-event-id"));
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const send = (text: string) => controller.enqueue(encoder.encode(text));
        this.#streams.set(session.id, () => {
          stop();
          try {
            controller.close();
          } catch (error) {
            // A stream the client already closed throws a TypeError, and needs no closing.
            if (!(error instanceof TypeError)) throw error;
          }
        });
        write = (id, message) =>
          send(`id: ${id}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`);
        this.#writers.set(session.id, write);
        session.streaming = true;
        if (request.headers.has("last-event-id")) this.#resume(session, resumeFrom, write);
        timer = setInterval(() => send(": keep alive\n\n"), KEEP_ALIVE_MS);
      },
      cancel: stop,
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }

  /**
   * Sends a stream opened again what the agent missed after the last notification it saw, or,
   * when that is no longer all kept (or the number is not one this session gave), tells it
   * every resource it follows changed, so it reads each again.
   */
  #resume(
    session: AgentSession,
    seen: number | null,
    write: (id: number, message: unknown) => void,
  ): void {
    const missed = seen === null ? null : session.sent.since(seen);
    if (missed === null) {
      this.#gateway.resumed(session);
      return;
    }
    for (const entry of missed) write(entry.id, entry.message);
  }

  /**
   * Ends a session at the client's request, releasing its locks.
   */
  async #end(request: Request, token: string | null): Promise<Response> {
    const session = this.#sessionOf(request, token);
    if (session instanceof Response) return session;
    // The gateway's end of the session lets go of its token and stream here too.
    await this.#gateway.close(session);
    return plain(200, "session ended");
  }

  /**
   * Lets go of what the endpoint started before it served anyone: the sweeping and the hearing of
   * closed sessions. For an endpoint whose port could not be listened on, so trying the next port
   * leaves no timer behind (#4015).
   */
  release(): void {
    clearInterval(this.#sweeper);
    this.#stopListening();
  }

  /**
   * Ends every access check and body read still waiting, every stream and every session.
   */
  async close(): Promise<void> {
    this.#closing.abort();
    clearInterval(this.#sweeper);
    for (const end of [...this.#streams.values()]) end();
    await this.#gateway.closeAll();
    this.#stopListening();
  }
}

/**
 * The server's request handler: each request is kept in `underWay` until its answer has been sent,
 * or could not be, so closing can wait for it a while. A client that went away before the answer
 * was sent is passed over; anything else is logged. `port` is read at each request, since the
 * system picks it when asked for port 0.
 */
function handlerFor(
  endpoint: HttpEndpoint,
  underWay: Set<Promise<void>>,
  port: () => number,
): Deno.ServeHandler<Deno.NetAddr> {
  return async (request, handling) => {
    const sent = handling.completed.then(
      () => {},
      (error) => loggedFallback(error, undefined, "agent", ...CLIENT_GONE_ERRORS),
    );
    underWay.add(sent);
    void sent.then(() => underWay.delete(sent));
    return refuseOutsider(request, port()) ?? await endpoint.handle(request);
  };
}

/**
 * Serves the gateway at http://127.0.0.1:{port}/mcp. Closing ends what the endpoint holds,
 * waits up to the close deadline for the requests under way, then stops the server and drops
 * every connection left, so a client that never finishes its request cannot hold it (#844).
 */
export function serveMcp(options: HttpOptions): McpEndpoint {
  const endpoint = new HttpEndpoint(
    options.gateway,
    options.access,
    options.bodyDeadlineMs ?? BODY_DEADLINE_MS,
  );
  const stopped = new AbortController();
  const signal = options.signal === undefined
    ? stopped.signal
    : AbortSignal.any([options.signal, stopped.signal]);
  const underWay = new Set<Promise<void>>();
  let port = options.port ?? DEFAULT_MCP_PORT;
  let server: Deno.HttpServer<Deno.NetAddr>;
  try {
    server = Deno.serve(
      { hostname: "127.0.0.1", port, signal, onListen: () => {} },
      handlerFor(endpoint, underWay, () => port),
    );
  } catch (error) {
    // The port could not be listened on (held by another program, for one): the endpoint made
    // for it lets go of its sweeping, so the next port tried leaves no timer behind (#4015).
    endpoint.release();
    throw error;
  }
  // With port 0 the system picks one; the Host check needs the real one.
  port = server.addr.port;
  // A server stopped by its signal ends every session and its sweeping with it.
  options.signal?.addEventListener("abort", () => void endpoint.close(), { once: true });
  let closed: Promise<void> | null = null;
  return {
    port,
    url: `http://127.0.0.1:${port}${MCP_PATH}`,
    closeAgents: (revoked) => options.gateway.closeAgents(revoked),
    setAgentMode: (agent, mode) => options.gateway.setAgentMode(agent, mode),
    moveThread: (thread, decision) => options.gateway.moveThread(thread, decision),
    close: () => {
      closed ??= (async () => {
        await endpoint.close();
        await settledWithin(underWay, options.closeDeadlineMs ?? CLOSE_DEADLINE_MS);
        // An answer counts as sent a moment before its connection has written it; aborting in
        // that moment would drop it, so the server is given a few milliseconds first.
        await delay(SENT_FLUSH_MS);
        // Aborting stops the server at once, dropping any connection still open.
        stopped.abort();
        await server.finished;
      })();
      return closed;
    },
  };
}
