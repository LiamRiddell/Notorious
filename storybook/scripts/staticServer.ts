/**
 * @module
 * A small file server for the built Storybook, so the screenshot and performance scripts open
 * the production build (minified, React in production mode) rather than the development
 * server. It listens on 127.0.0.1 only, on a port the system picks, answers GET and HEAD for
 * files inside the one folder it is given, and refuses every path that would leave it.
 */
import { UnexpectedError } from "../../packages/validation/errors.ts";
import { printError } from "../../tools/printing.ts";

/**
 * The content types of the files a Storybook build holds, by extension.
 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

/**
 * The content type for a file name, or a type that makes a browser download rather than run
 * anything it does not know.
 */
export function contentTypeOf(name: string): string {
  const dot = name.lastIndexOf(".");
  const extension = dot === -1 ? "" : name.slice(dot).toLowerCase();
  const known = Object.hasOwn(CONTENT_TYPES, extension) ? CONTENT_TYPES[extension] : undefined;
  return known ?? "application/octet-stream";
}

/**
 * Whether text holds a control character (below the space), which no file name here has.
 */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) < 32) return true;
  }
  return false;
}

/**
 * The path inside the served folder for a request's path, with forward slashes and no leading
 * slash, or undefined when the path is malformed or would leave the folder. `/` is
 * `index.html`.
 */
export function servedPath(requestPath: string): string | undefined {
  if (typeof requestPath !== "string" || requestPath.length > 1024) {
    return undefined;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch (error) {
    // A path whose escapes do not decode is refused; any other failure is passed on.
    if (error instanceof URIError) return undefined;
    throw error;
  }
  // A parent step, a drive, a backslash, a control character, or anything a URL would read
  // again (a percent sign, a question mark, a hash) is refused rather than cleaned.
  if (/[\\:%?#]/.test(decoded) || hasControlCharacter(decoded)) {
    return undefined;
  }
  const parts = decoded.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.some((part) => part === "..")) return undefined;
  return parts.length === 0 ? "index.html" : parts.join("/");
}

/**
 * A running server: its address, and how to stop it.
 */
export interface StaticServer {
  readonly url: string;
  close(): Promise<void>;
}

/**
 * Serves the files in `folder` until closed.
 */
export function serveFolder(folder: URL): StaticServer {
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    onListen: () => {},
  }, async (request) => {
    // Only reads, and only of files inside the folder; anything else is refused.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Only GET and HEAD", { status: 405 });
    }
    const path = servedPath(new URL(request.url).pathname);
    if (path === undefined) {
      return new Response("Not a path here", { status: 400 });
    }
    try {
      const body = await Deno.readFile(new URL(path, folder));
      const headers = {
        "content-type": contentTypeOf(path),
        "cache-control": "no-store",
      };
      return new Response(request.method === "HEAD" ? null : body, { headers });
    } catch (error) {
      // A file not there (or a folder) is not found; any other failure is logged, and answers
      // the same, so the run sees a missing file rather than a hung request.
      if (
        !(error instanceof Deno.errors.NotFound) && !(error instanceof Deno.errors.IsADirectory)
      ) {
        printError(UnexpectedError.from(error).message);
      }
      return new Response("Not found", { status: 404 });
    }
  });
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    close: async () => {
      await server.shutdown();
    },
  };
}
