/**
 * @module
 * Serves the app's pages to its own windows over HTTP on 127.0.0.1, the way `deno desktop`
 * expects (ADR-0009). A page's calls to bound functions, which the title bar needs, are only
 * delivered to a page loaded from the app's server, never to a `data:` page.
 *
 * The server answers one request shape and nothing else: a GET for a page's random path, from
 * this machine's address with the matching Host header. Every other request, from any other
 * local program or from a website rebinding a name to 127.0.0.1, gets a 404 with no body.
 * Pages are static HTML with their own Content Security Policy; nothing private is served.
 *
 * Under `deno desktop` the runtime picks a local port, puts it in `DENO_SERVE_ADDRESS`, opens
 * its first window on that address once a server there answers, and delivers a page's calls to
 * bound functions only on that address. `Deno.serve` reads the variable and binds there,
 * whatever port it was given, so the page host starts before any other server in the process
 * (the single instance server, the core worker's agent endpoint) and then clears the variable,
 * so those bind the ports they ask for instead of taking the window's address or failing.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Runtime as deno desktop
 *   participant Host as Page host (main thread)
 *   participant Others as Other servers
 *   Runtime->>Host: DENO_SERVE_ADDRESS=tcp:127.0.0.1:port
 *   Host->>Host: Deno.serve binds that port
 *   Host->>Host: clear DENO_SERVE_ADDRESS
 *   Others->>Others: Deno.serve binds the port each asks for
 *   Runtime->>Host: GET / until it answers, then opens the window there
 * ```
 */
import { randomHex } from "@notorious/common";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The variable `deno desktop` sets to the address its window opens on.
 */
export const SERVE_ADDRESS_VARIABLE = "DENO_SERVE_ADDRESS";

/**
 * An address on this machine to serve from.
 */
export interface ServeAddress {
  readonly hostname: string;
  readonly port: number;
}

/**
 * Reads `deno desktop`'s serve address, `tcp:127.0.0.1:<port>` (or `tcp:[::1]:<port>`), or
 * answers null for anything else: a missing variable, a socket path, a public address or a
 * port out of range.
 */
export function readServeAddress(value: unknown): ServeAddress | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const match = /^tcp:(127\.0\.0\.1|\[::1\]):(\d{1,5})$/.exec(value);
  if (match === null) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { hostname: match[1] === "[::1]" ? "::1" : "127.0.0.1", port };
}

/**
 * The part of the environment the page host reads and clears the serve address in.
 */
export interface ServeEnvironment {
  get(name: string): string | undefined;
  delete(name: string): void;
}

/**
 * Where the steps of opening the app are written, one line each, for someone reading the
 * terminal it was started from.
 */
export type StartupLog = (line: string) => void;

/**
 * The longest start-up line written, before the prefix.
 */
export const MAX_STARTUP_LINE = 400;

/**
 * One start-up line as written: prefixed, with control characters shown as spaces so a value
 * read from outside cannot start a line of its own, and cut to MAX_STARTUP_LINE.
 */
export function startupLine(line: string): string {
  const cleaned = String(line).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ");
  return `[notorious] ${cleaned.slice(0, MAX_STARTUP_LINE)}\n`;
}

/**
 * Writes one start-up line to standard error. A process with nowhere to write (a Windows
 * app started without a console, or a standard error closed or broken) drops it; any other
 * failure to write is logged, which keeps it for the crash log.
 */
export function writeStartupLine(line: string): void {
  try {
    Deno.stderr.writeSync(new TextEncoder().encode(startupLine(line)));
  } catch (error) {
    // The line is only a diagnostic: a standard error that is not there is no failure.
    loggedFallback(error, undefined, "shell", ...NO_STANDARD_ERROR);
  }
}

/**
 * How writing to standard error fails when there is none to write to: a handle that is not
 * there (a Windows app started without a console) or a pipe whose reader has gone.
 */
const NO_STANDARD_ERROR = [Deno.errors.BadResource, Deno.errors.BrokenPipe];

/**
 * The process environment, read and cleared without throwing where it is not allowed.
 */
const PROCESS_ENVIRONMENT: ServeEnvironment = {
  get: (name) => {
    try {
      return Deno.env.get(name);
    } catch (error) {
      // Without --allow-env the variable is not there to read; anything else is thrown on.
      if (!(error instanceof Deno.errors.NotCapable)) throw error;
      return undefined;
    }
  },
  delete: (name) => {
    try {
      Deno.env.delete(name);
    } catch (error) {
      // Without --allow-env the variable stays; the other servers then fail to bind it. Anything
      // else is thrown on.
      if (!(error instanceof Deno.errors.NotCapable)) throw error;
    }
  },
};

/**
 * The headers every page is served with.
 */
export const PAGE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
});

/**
 * A page path: a slash and 32 lowercase hex digits from the system's random source.
 */
export function newPagePath(): string {
  return "/" + randomHex(16);
}

const NOT_FOUND = () => new Response(null, { status: 404 });

/**
 * Answers one request from the pages being served. `host` is the server's own `127.0.0.1:port`;
 * the root path serves the first page, because the runtime opens the first window there.
 */
export function pageResponse(
  request: Request,
  pages: ReadonlyMap<string, string>,
  host: string,
  firstPath: string | null,
): Response {
  if (request.method !== "GET" && request.method !== "HEAD") return NOT_FOUND();
  if (request.headers.get("host") !== host) return NOT_FOUND();
  const url = URL.parse(request.url);
  if (url === null) return NOT_FOUND();
  if (url.search !== "" || url.hostname !== "127.0.0.1") return NOT_FOUND();
  const path = url.pathname === "/" ? firstPath : url.pathname;
  const html = path === null ? undefined : pages.get(path);
  if (html === undefined) return NOT_FOUND();
  return new Response(request.method === "HEAD" ? null : html, { headers: PAGE_HEADERS });
}

/**
 * Pages served to the app's windows.
 */
export interface PageHost {
  /**
   * Starts serving now, so the server is the process's first, and answers its origin, or null
   * when pages cannot be served. Adding a page starts it too; starting twice does nothing.
   */
  start(): string | null;
  /**
   * Serves a page and answers its address, or null when pages cannot be served.
   */
  add(html: string): string | null;
  /**
   * Serves `html` at a page's address from now on, so the page's next load (a reload
   * included) shows it. Answers false for an address not being served.
   */
  replace(url: string, html: string): boolean;
  /**
   * Stops serving a page.
   */
  remove(url: string): void;
}

/**
 * What a local page host is given: where it reads the serve address, and where it writes
 * each step.
 */
export interface LocalPageHostOptions {
  readonly environment?: ServeEnvironment;
  readonly log?: StartupLog;
}

/**
 * The page host for `deno desktop`: one localhost server for the process, started first.
 */
export class LocalPageHost implements PageHost {
  readonly #pages = new Map<string, string>();
  readonly #environment: ServeEnvironment;
  readonly #log: StartupLog;
  #origin: string | null = null;
  #first: string | null = null;
  #failed = false;
  #server: Deno.HttpServer | null = null;

  constructor(options: LocalPageHostOptions = {}) {
    this.#environment = options.environment ?? PROCESS_ENVIRONMENT;
    this.#log = options.log ?? writeStartupLine;
  }

  start(): string | null {
    if (this.#origin !== null || this.#failed) return this.#origin;
    const variable = this.#environment.get(SERVE_ADDRESS_VARIABLE);
    const address = readServeAddress(variable);
    try {
      let host = "";
      const server = Deno.serve(
        { hostname: "127.0.0.1", port: 0, onListen() {} },
        (request) => pageResponse(request, this.#pages, host, this.#first),
      );
      host = `127.0.0.1:${server.addr.port}`;
      this.#origin = `http://${host}`;
      this.#server = server;
    } catch (error) {
      // Not granted --allow-net=127.0.0.1, or the address is taken: pages load as data: URLs.
      this.#failed = true;
      this.#log(
        `page host: could not serve pages (${describe(error)}); pages load as data: URLs, ` +
          "without bound functions or the custom title bar",
      );
      return null;
    }
    this.#announce(variable, address);
    return this.#origin;
  }

  /**
   * Says where pages are served and, under `deno desktop`, clears the serve address so the
   * process's other servers bind the ports they ask for.
   */
  #announce(variable: string | undefined, address: ServeAddress | null): void {
    if (variable === undefined) {
      this.#log(
        `page host: serving on ${this.#origin} (no ${SERVE_ADDRESS_VARIABLE}, a port of its own)`,
      );
      return;
    }
    const expected = address === null ? "an address it could not read" : `port ${address.port}`;
    this.#log(`page host: serving on ${this.#origin}; ${SERVE_ADDRESS_VARIABLE} named ${expected}`);
    this.#environment.delete(SERVE_ADDRESS_VARIABLE);
    const cleared = this.#environment.get(SERVE_ADDRESS_VARIABLE) === undefined;
    this.#log(
      cleared
        ? `page host: cleared ${SERVE_ADDRESS_VARIABLE}, so later servers bind their own ports`
        : `page host: could not clear ${SERVE_ADDRESS_VARIABLE}; later servers may fail to bind`,
    );
  }

  add(html: string): string | null {
    const origin = this.start();
    if (origin === null) return null;
    const path = newPagePath();
    this.#pages.set(path, html);
    this.#first ??= path;
    return origin + path;
  }

  replace(url: string, html: string): boolean {
    const path = this.#pathOf(url);
    if (path === null || !this.#pages.has(path)) return false;
    this.#pages.set(path, html);
    return true;
  }

  remove(url: string): void {
    const path = this.#pathOf(url);
    if (path === null) return;
    this.#pages.delete(path);
    if (this.#first === path) this.#first = null;
  }

  /**
   * Stops the server. The app keeps it for its whole run; tests stop it.
   */
  async close(): Promise<void> {
    await this.#server?.shutdown();
    this.#server = null;
  }

  /**
   * The path of an address this host serves, or null for any other address.
   */
  #pathOf(url: string): string | null {
    const origin = this.#origin;
    if (origin === null || !url.startsWith(origin + "/")) return null;
    return url.slice(origin.length);
  }
}

/**
 * A thrown value as a short line of text.
 */
function describe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.slice(0, 200);
}
