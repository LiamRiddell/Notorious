/**
 * @module
 * The feedback server (ADR-0562): a small loopback-only HTTP server the overlay posts comments to
 * and hears status changes from. It binds `127.0.0.1` on a port it picks (the last one when it is
 * free), keeps a token in `.feedback/session.json`, refuses any request whose host or origin is not
 * loopback or whose token is wrong, caps every body, and reads every body through the schemas. The
 * store is the only state: the server holds none of its own, so a restart loses nothing.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page as Overlay in the page
 *   participant Server
 *   participant Store as .feedback
 *   participant Agent as deno task feedback
 *   Page->>Server: POST /items (token, origin)
 *   Server->>Store: items/id.json
 *   Agent->>Store: events/id/claim.json, fixed.json
 *   Store-->>Server: file change
 *   Server-->>Page: SSE changed, fixed
 * ```
 */
import { dirname, join } from "@std/path";
import { checkJson } from "@notorious/validation";
import { logFailure } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  ConflictError,
  InvalidOperationError,
  LimitExceededError,
  NotFoundError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import {
  allowedOrigin,
  judgeRequest,
  makeToken,
  readSession,
  SESSION_FILE,
  TOKEN_HEADER,
} from "./access.ts";
import { ChangeStore } from "./changeStore.ts";
import { ChangeActions, type CheckRunner } from "./commit.ts";
import { publishFile } from "./files.ts";
import { routeImages } from "./imageRoutes.ts";
import { readKit } from "./kitReader.ts";
import { FEEDBACK_MARKER } from "./marker.ts";
import {
  captureSchema,
  FEEDBACK_LIMITS,
  type FeedbackSession,
  type FeedbackView,
  ownerActionSchema,
  ownerTextSchema,
  STOP_NOTE,
} from "./schema.ts";
import { FeedbackStore } from "./store.ts";
import { VariationStore } from "./variationStore.ts";
import { routeVariations } from "./variationRoutes.ts";
import { runLightGates } from "../devLoop/gates.ts";

/**
 * The name of the overlay bundle in the store.
 */
export const OVERLAY_FILE = "overlay.js";

/**
 * What the server sends the pages that listen.
 */
export type FeedbackSignal =
  | { readonly type: "hello" }
  | { readonly type: "changed" }
  | { readonly type: "fixed"; readonly id: string };

/**
 * The words of a refusal for each reason.
 */
const REFUSALS = {
  host: "the host is not this server",
  origin: "the origin is not a loopback page",
  token: "the token is wrong",
} as const;

/**
 * The status a failure answers with.
 */
function statusOf(error: unknown): number {
  if (error instanceof ArgumentError) return 400;
  if (error instanceof NotFoundError) return 404;
  if (error instanceof ConflictError || error instanceof InvalidOperationError) return 409;
  if (error instanceof LimitExceededError) return 413;
  if (error instanceof UnauthorizedError) return 403;
  return 500;
}

/**
 * The refusal for a body that failed its schema.
 */
function refusal(problem: { readonly path: string; readonly message: string }): ArgumentError {
  return new ArgumentError({ message: `${problem.path}: ${problem.message}` });
}

/**
 * The header lines that let a loopback page read an answer.
 */
export function corsHeaders(request: Request): Record<string, string> {
  const origin = allowedOrigin(request);
  if (origin === null) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": `content-type, ${TOKEN_HEADER}`,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "vary": "origin",
  };
}

/**
 * Reads a request's body as text, refusing one past `FEEDBACK_LIMITS.body` bytes before or while
 * it is read.
 */
export async function readBody(request: Request): Promise<string> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > FEEDBACK_LIMITS.body) {
    throw new LimitExceededError({ message: "the body is larger than the limit" });
  }
  const reader = request.body?.getReader();
  if (reader === undefined) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > FEEDBACK_LIMITS.body) {
        await reader.cancel();
        throw new LimitExceededError({ message: "the body is larger than the limit" });
      }
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } catch (error) {
    // The fatal decoder refuses bytes that are not UTF-8 with a TypeError.
    if (!(error instanceof TypeError)) throw error;
    throw new ArgumentError({ message: "the body is not UTF-8 text", cause: error });
  }
}

/**
 * Where Done and Revert work: the repository, and the checks Done runs first.
 */
export interface RepositoryOptions {
  /**
   * The repository's root; the folder above the store when not given.
   */
  readonly repositoryRoot?: string;
  /**
   * The checks Done runs on a thread's files; format, lint and type check when not given.
   */
  readonly checks?: CheckRunner;
}

/**
 * The handler of the server's requests, with the pages listening for changes.
 */
export class FeedbackHandler {
  readonly store: FeedbackStore;
  readonly #session: FeedbackSession;
  readonly #overlayPath: string;
  readonly #listeners = new Set<(signal: FeedbackSignal) => void>();
  readonly #endings = new Set<() => void>();
  readonly #actions: ChangeActions;
  readonly #repositoryRoot: string;
  readonly #variations: VariationStore;
  #known = new Map<string, string>();
  #threads = new Map<string, string>();

  constructor(
    store: FeedbackStore,
    session: FeedbackSession,
    overlayPath: string,
    repository: RepositoryOptions = {},
  ) {
    this.store = store;
    this.#session = session;
    this.#overlayPath = overlayPath;
    // The store is `.feedback` at the repository's root, so git runs one folder up.
    this.#repositoryRoot = repository.repositoryRoot ?? dirname(store.root);
    this.#variations = new VariationStore(store.root);
    this.#actions = new ChangeActions({
      repositoryRoot: this.#repositoryRoot,
      changes: new ChangeStore(store.root),
      threads: store,
      checks: repository.checks ?? runLightGates,
      leaseFile: join(store.root, "leases.json"),
    });
  }

  /**
   * Compares the store with what the pages were last told, and tells them what changed: that
   * something did, and which items became fixed.
   */
  async refresh(): Promise<void> {
    const views = await this.store.list();
    // The status key moves only when the status does, so a note on a fixed item never reloads a page;
    // the thread key moves with every line, so the panel redraws for a note.
    const next = new Map(views.map((view) => [view.id, `${view.status}:${view.generation}`]));
    // A design thread's variation files move on their own (a round, a pick, an applied preview).
    const designs = new Map(
      await Promise.all(
        views.filter((view) => view.capture?.design !== undefined).map(async (view) =>
          [view.id, (await this.#variations.events(view.id)).length] as const
        ),
      ),
    );
    const threads = new Map(
      views.map((view) => [
        view.id,
        `${next.get(view.id)}:${view.eventCount}:${view.images?.length ?? 0}:${
          designs.get(view.id) ?? 0
        }`,
      ]),
    );
    const fixed = views.filter((view) =>
      view.status === "fixed" && this.#known.get(view.id) !== next.get(view.id)
    );
    const changed = threads.size !== this.#threads.size ||
      [...threads].some(([id, value]) => this.#threads.get(id) !== value);
    this.#known = next;
    this.#threads = threads;
    if (changed) this.#send({ type: "changed" });
    for (const view of fixed) this.#send({ type: "fixed", id: view.id });
  }

  /**
   * Answers one request. A failure becomes its status; nothing thrown escapes.
   */
  async handle(request: Request): Promise<Response> {
    // Order matters: preflight, health and the overlay need no token; everything else is judged.
    const url = new URL(request.url);
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(request) });
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return Response.json({ ok: true, marker: FEEDBACK_MARKER });
      }
      if (request.method === "GET" && url.pathname === `/${OVERLAY_FILE}`) {
        return await this.#overlay(request);
      }
      const refusal = judgeRequest(
        request,
        this.#session,
        // Only the event stream, which cannot send a header, may carry the token in its address.
        request.headers.get(TOKEN_HEADER) ??
          (url.pathname === "/events" ? url.searchParams.get("token") : null),
      );
      if (refusal !== null) return this.#json(request, { error: REFUSALS[refusal] }, 403);
      return await this.#route(request, url);
    } catch (error) {
      if (statusOf(error) === 500) logFailure(error, "process");
      const message = statusOf(error) === 500
        ? "the server failed on this request"
        : errorMessage(error);
      return this.#json(request, { error: message }, statusOf(error));
    }
  }

  /**
   * Handles the three posts that add something: a comment, a free message and a reply. Answers null
   * for any other route.
   */
  async #create(request: Request, pathname: string): Promise<Response | null> {
    if (request.method !== "POST") return null;
    const reply = /^\/items\/([^/]+)\/reply$/.exec(pathname);
    if (pathname === "/items") {
      const parsed = checkJson(captureSchema, await readBody(request), "body");
      if (!parsed.ok) throw refusal(parsed.problem);
      const item = await this.store.add(parsed.value);
      await this.refresh();
      return this.#json(request, { id: item.id }, 201);
    }
    if (pathname !== "/messages" && reply === null) return null;
    const words = checkJson(ownerTextSchema, await readBody(request), "body");
    if (!words.ok) throw refusal(words.problem);
    const item = reply === null
      ? await this.store.addMessage(words.value.text)
      : await this.store.addToThread(reply[1] ?? "", "replied", "owner", words.value.text);
    await this.refresh();
    return this.#json(request, { id: item.id }, 201);
  }

  async #route(request: Request, url: URL): Promise<Response> {
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/items") {
      return this.#json(request, { items: await this.store.list() }, 200);
    }
    if (request.method === "GET" && pathname === "/events") return this.#stream(request);
    const created = await this.#create(request, pathname);
    if (created !== null) return created;
    const picture = await routeImages(request, url, {
      store: this.store,
      refresh: () => this.refresh(),
      json: (asked, body, status) => this.#json(asked, body, status),
      cors: corsHeaders,
    });
    if (picture !== null) return picture;
    const action = /^\/items\/([^/]+)\/(reopen|dismiss|stop)$/.exec(pathname);
    if (request.method === "POST" && action !== null) {
      return await this.#ownerAction(request, action[1] ?? "", action[2] ?? "");
    }
    // Design mode routes come before the change routes: both live under /items/<id>/.
    const design = await routeVariations(request, url, {
      store: this.store,
      variations: this.#variations,
      kit: () => readKit(this.#repositoryRoot),
      refresh: () => this.refresh(),
      json: (asked, body, status) => this.#json(asked, body, status),
      body: readBody,
    });
    if (design !== null) return design;
    const change = /^\/items\/([^/]+)\/(change|done|revert)$/.exec(pathname);
    if (change !== null) return await this.#change(request, change[1] ?? "", change[2] ?? "");
    return this.#json(request, { error: "not found" }, 404);
  }

  /**
   * The thread's change (GET), and Done and Revert (POST). A refusal is a 409 with plain words.
   */
  async #change(request: Request, id: string, action: string): Promise<Response> {
    if (action === "change") {
      if (request.method !== "GET") return this.#json(request, { error: "not found" }, 404);
      return this.#json(request, await this.#actions.summary(id), 200);
    }
    if (request.method !== "POST") return this.#json(request, { error: "not found" }, 404);
    // Neither action reads a body; whatever the page sends is ignored.
    const answer = action === "done"
      ? await this.#actions.done(id)
      : await this.#actions.revert(id);
    await this.refresh();
    return this.#json(request, answer, 200);
  }

  async #ownerAction(request: Request, id: string, action: string): Promise<Response> {
    const body = checkJson(ownerActionSchema, (await readBody(request)) || "{}", "body");
    if (!body.ok) {
      throw new ArgumentError({ message: `${body.problem.path}: ${body.problem.message}` });
    }
    const note = body.value.note ?? "";
    const view: FeedbackView = action === "reopen"
      ? await this.store.reopen(id, "owner", note)
      : action === "stop"
      // Stop is a note on the thread; the dev loop hears it and ends that run.
      ? await this.store.addToThread(id, "noted", "owner", STOP_NOTE)
      : await this.store.dismiss(id, "owner", note);
    await this.refresh();
    return this.#json(request, { id: view.id, status: view.status }, 200);
  }

  async #overlay(request: Request): Promise<Response> {
    const host = request.headers.get("host");
    if (
      host === null ||
      !new RegExp(`^(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${this.#session.port}$`).test(host)
    ) {
      return this.#json(request, { error: REFUSALS.host }, 403);
    }
    try {
      const source = await Deno.readTextFile(this.#overlayPath);
      return new Response(source, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
      });
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      throw new NotFoundError({
        message: "the overlay is not bundled; run `deno task feedback:bundle`",
      });
    }
  }

  /**
   * Ends every open event stream, so a page that is listening cannot hold the server open.
   */
  closeStreams(): void {
    for (const end of [...this.#endings]) end();
  }

  #stream(request: Request): Response {
    let listener: ((signal: FeedbackSignal) => void) | undefined;
    let keepAlive: ReturnType<typeof setInterval> | undefined;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const write = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch (error) {
            // The page went away between the signal and the write; it is dropped with its stream.
            if (!(error instanceof TypeError)) throw error;
          }
        };
        listener = (signal) => write(`data: ${JSON.stringify(signal)}\n\n`);
        this.#listeners.add(listener);
        const ending = () => {
          clearInterval(keepAlive);
          if (listener !== undefined) this.#listeners.delete(listener);
          this.#endings.delete(ending);
          try {
            controller.close();
          } catch (error) {
            // The stream was already closed by the page; that is the end wanted.
            if (!(error instanceof TypeError)) throw error;
          }
        };
        this.#endings.add(ending);
        keepAlive = setInterval(() => write(": keep-alive\n\n"), 15_000);
        write("retry: 2000\n\n");
        listener({ type: "hello" });
      },
      cancel: () => {
        clearInterval(keepAlive);
        if (listener !== undefined) this.#listeners.delete(listener);
      },
    });
    return new Response(body, {
      headers: {
        ...corsHeaders(request),
        "content-type": "text/event-stream",
        "cache-control": "no-store",
      },
    });
  }

  #json(request: Request, body: unknown, status: number): Response {
    return Response.json(body, {
      status,
      headers: { ...corsHeaders(request), "cache-control": "no-store" },
    });
  }

  #send(signal: FeedbackSignal): void {
    for (const listener of this.#listeners) listener(signal);
  }
}

/**
 * The words of an error the page may be told: its message, which holds no vault text.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : "the request failed";
}

/**
 * A running feedback server.
 */
export interface FeedbackServer {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly handler: FeedbackHandler;
  /**
   * Stops listening and watching, and ends every page's stream.
   */
  close(): Promise<void>;
}

/**
 * What a server is started with.
 */
export interface ServerOptions {
  /**
   * The store's folder.
   */
  readonly root: string;
  /**
   * The port to try first; a free random port is used when it is taken or not given.
   */
  readonly port?: number;
  /**
   * Where the overlay bundle is; `overlay.js` in the store when not given.
   */
  readonly overlayPath?: string;
  /**
   * The repository and the checks Done and Revert use; tests give their own.
   */
  readonly repository?: RepositoryOptions;
}

/**
 * Starts the server for the store in `options.root`: it keeps the token of an earlier session so
 * pages loaded before a restart still work, tries the earlier port, writes the session file, and
 * watches the store for changes to tell the pages.
 */
export async function startFeedbackServer(options: ServerOptions): Promise<FeedbackServer> {
  // The earlier session's token and port are kept when there is one, so open pages stay connected.
  const store = new FeedbackStore(options.root);
  await store.open();
  const earlier = await readSession(options.root);
  const token = earlier?.token ?? makeToken();
  const { server, port } = listen(options, earlier, (request) => handler.handle(request));
  const session: FeedbackSession = { port, token, startedAt: new Date().toISOString() };
  const handler = new FeedbackHandler(
    store,
    session,
    options.overlayPath ?? join(options.root, OVERLAY_FILE),
    options.repository,
  );
  await publishFile(join(options.root, SESSION_FILE), JSON.stringify(session));
  await handler.refresh();
  const watcher = watchStore(options.root, () => handler.refresh());
  return {
    port,
    token,
    url: `http://127.0.0.1:${port}`,
    handler,
    close: async () => {
      watcher.stop();
      // Open pages hold their streams; end them first or shutdown waits for them forever.
      handler.closeStreams();
      await server.shutdown();
    },
  };
}

/**
 * Starts listening on the earlier session's port when it is free, else on any free port.
 */
function listen(
  options: ServerOptions,
  earlier: FeedbackSession | null,
  serve: (request: Request) => Promise<Response>,
): { server: Deno.HttpServer; port: number } {
  const tries = [options.port ?? earlier?.port ?? 0, 0];
  for (const port of tries) {
    try {
      const server = Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, serve);
      return { server, port: server.addr.port };
    } catch (error) {
      if (!(error instanceof Deno.errors.AddrInUse) || port === 0) throw error;
    }
  }
  throw new ConflictError({ message: "no port could be bound" });
}

/**
 * Calls `refresh` after the store's files change, at most once per 100 ms, and every 5 seconds
 * as a safeguard when the platform misses a change.
 */
function watchStore(root: string, refresh: () => Promise<void>): { stop(): void } {
  // Changes arrive in bursts (a temporary file, then its rename), so refreshes are spaced 100 ms.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      refresh().catch((error: unknown) => logFailure(error, "process"));
    }, 100);
  };
  const watcher = Deno.watchFs(root, { recursive: true });
  const loop = (async () => {
    for await (const _event of watcher) run();
  })().catch((error: unknown) => {
    if (!stopped) logFailure(error, "process");
  });
  const poll = setInterval(run, 5_000);
  return {
    stop: () => {
      stopped = true;
      clearInterval(poll);
      clearTimeout(timer);
      watcher.close();
      void loop;
    },
  };
}
