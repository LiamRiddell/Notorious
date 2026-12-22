/**
 * @module
 * An in-process fake of a WebDAV server for the adapter's tests (#1447), listening on 127.0.0.1
 * so every request goes through real `fetch` and real HTTP, and never a real account. It keeps a
 * tree of folders and files under one root folder, checks Basic authentication, and answers
 * `PROPFIND`, `GET`, `PUT` (with `If-None-Match`), `MKCOL` and `DELETE` (with `If-Match`, and
 * removing a folder whole, as real servers do) the way Nextcloud's sabre/dav does. It can be told
 * to misbehave: overwrite, redirect, answer slowly, break off partway, answer a folder with a page,
 * cut a multistatus short, declare entities, or name entries elsewhere.
 */
import { delay } from "@notorious/common";
import { encodeBase64 } from "@std/encoding";

/**
 * The fake's root folder and login.
 */
export const FAKE_DAV = {
  root: "/remote.php/dav/files/alex/Notorious/",
  username: "alex",
  password: "app-password: with spaces",
} as const;

/**
 * How a multistatus can be broken.
 */
export type MultistatusFault = "cut-short" | "doctype" | "oversized" | "elsewhere" | "not-xml";

/**
 * Ways the fake can misbehave, each off until a test sets it.
 */
export interface FakeDavFaults {
  overwrites?: boolean | undefined;
  noConditionalPuts?: boolean | undefined;
  redirectTo?: string | undefined;
  answerAfterMs?: number | undefined;
  dropReadsPartway?: boolean | undefined;
  folderGetPage?: boolean | undefined;
  multistatus?: MultistatusFault | undefined;
  full?: boolean | undefined;
}

/**
 * One file or folder of the tree.
 */
type Node =
  | { readonly kind: "folder" }
  | { readonly kind: "file"; readonly bytes: Uint8Array; readonly etag: string };

const ENCODER = new TextEncoder();

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: code, headers });
}

/**
 * The fake server. `start` it, point the adapter at `url`, and `close` it at the end.
 */
export class FakeWebDavServer {
  readonly nodes = new Map<string, Node>([["", { kind: "folder" }]]);
  readonly faults: FakeDavFaults = {};
  readonly requests: string[] = [];
  #etags = 0;
  readonly #authorization = `Basic ${
    encodeBase64(ENCODER.encode(`${FAKE_DAV.username}:${FAKE_DAV.password}`))
  }`;
  readonly #server: Deno.HttpServer<Deno.NetAddr>;

  private constructor() {
    this.#server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen: () => {} },
      (request) => this.#handle(request),
    );
  }

  /**
   * Starts a fake server with an empty root folder.
   */
  static start(): FakeWebDavServer {
    return new FakeWebDavServer();
  }

  /**
   * The root folder's address.
   */
  get url(): string {
    return `http://127.0.0.1:${this.#server.addr.port}${FAKE_DAV.root}`;
  }

  /**
   * The server's own address, with no path.
   */
  get origin(): string {
    return `http://127.0.0.1:${this.#server.addr.port}`;
  }

  /**
   * Removes the root folder and everything in it, as a person who deletes it does.
   */
  removeRoot(): void {
    this.nodes.clear();
  }

  /**
   * The files held, by path inside the root.
   */
  files(): string[] {
    return [...this.nodes].flatMap(([path, node]) => node.kind === "file" ? [path] : []);
  }

  /**
   * Stops the server, waiting for requests in flight.
   */
  async close(): Promise<void> {
    await this.#server.shutdown();
  }

  async #handle(request: Request): Promise<Response> {
    // Faults that come before anything is read, then the login, then the method on the path
    // inside the root.
    const url = new URL(request.url);
    this.requests.push(`${request.method} ${url.pathname}`);
    if (this.faults.answerAfterMs !== undefined) await delay(this.faults.answerAfterMs);
    if (this.faults.redirectTo !== undefined) {
      return status(307, { location: `${this.faults.redirectTo}${url.pathname}` });
    }
    const body = new Uint8Array(await request.arrayBuffer());
    if (request.headers.get("authorization") !== this.#authorization) {
      return status(401, { "www-authenticate": 'Basic realm="fake"' });
    }
    if (!url.pathname.startsWith(FAKE_DAV.root) && `${url.pathname}/` !== FAKE_DAV.root) {
      return status(404);
    }
    const key = url.pathname.slice(FAKE_DAV.root.length).split("/").filter((part) => part !== "")
      .map((part) => decodeURIComponent(part)).join("/");
    switch (request.method) {
      case "PROPFIND":
        return this.#propfind(request, key);
      case "GET":
        return this.#get(key);
      case "PUT":
        return this.#put(request, key, body);
      case "MKCOL":
        return this.#mkcol(key);
      case "DELETE":
        return this.#delete(request, key);
      default:
        return status(405);
    }
  }

  /**
   * The folder holding `key`, as a key.
   */
  #parentOf(key: string): string {
    const slash = key.lastIndexOf("/");
    return slash === -1 ? "" : key.slice(0, slash);
  }

  #href(key: string, node: Node): string {
    const encoded = key.split("/").filter((part) => part !== "").map(encodeURIComponent).join("/");
    const path = `${FAKE_DAV.root}${encoded}`;
    return node.kind === "folder" && encoded !== "" ? `${path}/` : path;
  }

  #response(href: string, node: Node): string {
    const type = node.kind === "folder" ? "<d:collection/>" : "";
    const etag = node.kind === "file" ? `<d:getetag>${node.etag}</d:getetag>` : "";
    return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>` +
      `<d:resourcetype>${type}</d:resourcetype>${etag}</d:prop>` +
      `<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  }

  #propfind(request: Request, key: string): Response {
    const node = this.nodes.get(key);
    if (node === undefined) return status(404);
    const responses = [this.#response(this.#href(key, node), node)];
    if (request.headers.get("depth") === "1" && node.kind === "folder") {
      const prefix = key === "" ? "" : `${key}/`;
      for (const [path, child] of this.nodes) {
        const rest = path.slice(prefix.length);
        if (path.startsWith(prefix) && rest !== "" && !rest.includes("/")) {
          responses.push(this.#response(this.#href(path, child), child));
        }
      }
      if (this.faults.multistatus === "elsewhere") responses.push(...this.#elsewhere(prefix));
    }
    const xml = `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<d:multistatus xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns">${
        responses.join("")
      }</d:multistatus>`;
    return new Response(this.#broken(xml), {
      status: 207,
      headers: { "content-type": "application/xml; charset=utf-8" },
    });
  }

  /**
   * Entries a hostile server names beside the real ones: on another host, outside the folder,
   * deeper in it, with names no vault takes, and one with no properties found.
   */
  #elsewhere(prefix: string): string[] {
    const folder: Node = { kind: "folder" };
    const file: Node = { kind: "file", bytes: new Uint8Array(), etag: '"x"' };
    const inside = `${FAKE_DAV.root}${prefix}`;
    return [
      this.#response("https://other.example/evil.bin", file),
      this.#response("/somewhere/else.bin", file),
      this.#response(`${inside}deeper/x.bin`, file),
      this.#response(`${inside}..`, folder),
      this.#response(`${inside}%2e%2e%2fescape.bin`, file),
      this.#response(`${inside}a%2Fb.bin`, file),
      this.#response(`${inside}%ZZ.bin`, file),
      this.#response(`${inside}.hidden`, file),
      this.#response(`${inside}con.txt`, file),
      `<d:response><d:href>${inside}gone.bin</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`,
    ];
  }

  #broken(xml: string): string {
    switch (this.faults.multistatus) {
      case "cut-short":
        return xml.slice(0, Math.floor(xml.length / 2));
      case "oversized":
        return xml.replace("<d:response>", `<!--${"x".repeat(256 * 1024)}--><d:response>`);
      case "doctype":
        return `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>` +
          xml.slice(xml.indexOf("\n") + 1).replace("<d:href>", "<d:href>&b;");
      case "not-xml":
        return "<html><body>Maintenance</body></html>";
      default:
        return xml;
    }
  }

  #get(key: string): Response {
    const node = this.nodes.get(key);
    if (node === undefined) return status(404);
    if (node.kind === "folder") {
      return this.faults.folderGetPage === true
        ? new Response("<html><body>Index</body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        })
        : status(501);
    }
    if (this.faults.dropReadsPartway !== true) {
      return new Response(node.bytes.slice(), {
        headers: { "content-type": "application/octet-stream" },
      });
    }
    const half = node.bytes.slice(0, Math.floor(node.bytes.byteLength / 2));
    // Closing short of the declared length makes the server drop the connection.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(half);
        controller.close();
      },
    });
    return new Response(stream, { headers: { "content-length": String(node.bytes.byteLength) } });
  }

  #put(request: Request, key: string, body: Uint8Array): Response {
    if (this.nodes.get(this.#parentOf(key))?.kind !== "folder") return status(409);
    const held = this.nodes.get(key);
    const conditional = request.headers.get("if-none-match") === "*";
    if (conditional && this.faults.noConditionalPuts === true) return status(501);
    // Nothing below waits, so the check and the placing are one step, as a server's lock makes it.
    if (conditional && held !== undefined && this.faults.overwrites !== true) return status(412);
    if (held?.kind === "folder") return status(405);
    if (this.faults.full === true) return status(507);
    this.#etags += 1;
    this.nodes.set(key, { kind: "file", bytes: body.slice(), etag: `"etag-${this.#etags}"` });
    return status(held === undefined ? 201 : 204);
  }

  #mkcol(key: string): Response {
    if (this.nodes.has(key)) return status(405);
    if (this.nodes.get(this.#parentOf(key))?.kind !== "folder") return status(409);
    this.nodes.set(key, { kind: "folder" });
    return status(201);
  }

  #delete(request: Request, key: string): Response {
    const node = this.nodes.get(key);
    if (node === undefined) return status(404);
    const match = request.headers.get("if-match");
    if (match !== null && (node.kind !== "file" || node.etag !== match)) return status(412);
    // A folder is removed with everything in it, as RFC 4918 has servers do.
    for (const path of [...this.nodes.keys()]) {
      if (path === key || path.startsWith(`${key}/`)) this.nodes.delete(path);
    }
    return status(204);
  }
}

/**
 * Bytes of `text`, for tests.
 */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return ENCODER.encode(text);
}
