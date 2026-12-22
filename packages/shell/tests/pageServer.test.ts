import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import {
  LocalPageHost,
  MAX_STARTUP_LINE,
  newPagePath,
  PAGE_HEADERS,
  pageResponse,
  readServeAddress,
  SERVE_ADDRESS_VARIABLE,
  startupLine,
  writeStartupLine,
} from "../module.ts";

const HOST = "127.0.0.1:50123";
const PATH = "/0123456789abcdef0123456789abcdef";
const PAGES = new Map([[PATH, "<!doctype html><p>page</p>"]]);

function get(path: string, options: RequestInit & { host?: string | null } = {}): Request {
  const headers = new Headers(options.headers);
  if (options.host !== null) headers.set("host", options.host ?? HOST);
  return new Request(`http://${HOST}${path}`, { ...options, headers });
}

Deno.test("newPagePath is a slash and 32 hex digits, different every time", () => {
  const paths = new Set(Array.from({ length: 200 }, newPagePath));
  assertEquals(paths.size, 200);
  for (const path of paths) assert(/^\/[0-9a-f]{32}$/.test(path), path);
});

Deno.test("pageResponse serves a page at its path, and the first page at the root", async () => {
  const response = pageResponse(get(PATH), PAGES, HOST, PATH);
  assertEquals(response.status, 200);
  assertEquals(await response.text(), "<!doctype html><p>page</p>");
  for (const [name, value] of Object.entries(PAGE_HEADERS)) {
    assertEquals(response.headers.get(name), value);
  }
  assertEquals(
    await pageResponse(get("/"), PAGES, HOST, PATH).text(),
    "<!doctype html><p>page</p>",
  );
});

Deno.test("pageResponse answers HEAD without a body", async () => {
  const response = pageResponse(get(PATH, { method: "HEAD" }), PAGES, HOST, PATH);
  assertEquals(response.status, 200);
  assertEquals(await response.text(), "");
});

Deno.test("pageResponse refuses every other method", () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
    assertEquals(pageResponse(get(PATH, { method }), PAGES, HOST, PATH).status, 404, method);
  }
});

Deno.test("pageResponse refuses a site that rebinds its name to 127.0.0.1", () => {
  for (const host of ["evil.example:50123", "localhost:50123", "127.0.0.1:1", "127.0.0.1", ""]) {
    assertEquals(pageResponse(get(PATH, { host }), PAGES, HOST, PATH).status, 404, host);
  }
  assertEquals(pageResponse(get(PATH, { host: null }), PAGES, HOST, PATH).status, 404);
});

Deno.test("pageResponse refuses unknown paths, escapes, prototype names and query strings", () => {
  const paths = [
    "/0123456789abcdef0123456789abcdee",
    PATH + "/",
    PATH.toUpperCase(),
    PATH + "?x=1",
    "//" + PATH,
    "/favicon.ico",
    ...PATH_ESCAPES.map((escape) => "/" + encodeURI(escape)),
    ...PROTOTYPE_WORDS.map((w) => "/" + w),
  ];
  // With no first page, a path that the URL parser folds back to the root is refused too.
  for (const path of paths) {
    assertEquals(pageResponse(get(path), PAGES, HOST, null).status, 404, path);
  }
});

Deno.test("pageResponse answers 404 at the root once there is no first page", () => {
  assertEquals(pageResponse(get("/"), PAGES, HOST, null).status, 404);
  assertEquals(pageResponse(get("/"), new Map(), HOST, PATH).status, 404);
});

Deno.test({
  name: "a local page host without --allow-net falls back, never throws",
  // Without network access, as a build without --allow-net=127.0.0.1 would run, the shell
  // loads pages as data: URLs instead.
  permissions: { net: false, read: true, env: true },
  fn: () => {
    const host = new LocalPageHost({ log: () => {} });
    assertEquals(host.add("<p>x</p>"), null);
    assertEquals(host.add("<p>y</p>"), null, "it does not retry on every page");
    host.remove("http://127.0.0.1:1/x");
  },
});

Deno.test("each served page has its own unguessable address", () => {
  assertNotEquals(newPagePath(), newPagePath());
});

Deno.test("a local page host serves a replaced page at the same address", async () => {
  const host = new LocalPageHost({ log: () => {} });
  const url = host.add("<p>first</p>");
  assert(url !== null);
  assertEquals(await (await fetch(url)).text(), "<p>first</p>");
  assertEquals(host.replace(url, "<p>second</p>"), true);
  assertEquals(await (await fetch(url)).text(), "<p>second</p>", "a reload shows the new page");
  host.remove(url);
  assertEquals(host.replace(url, "<p>third</p>"), false, "a page no longer served stays gone");
  const gone = await fetch(url);
  assertEquals(gone.status, 404);
  await gone.body?.cancel();
  await host.close();
});

Deno.test("a local page host replaces only pages it serves", async () => {
  const host = new LocalPageHost({ log: () => {} });
  const url = host.add("<p>first</p>");
  assert(url !== null);
  const origin = url.slice(0, url.lastIndexOf("/"));
  const strangers = [
    "",
    "http://127.0.0.1:1/x",
    "http://evil.example" + url.slice(url.lastIndexOf("/")),
    origin + "/0123456789abcdef0123456789abcdef",
    ...PROTOTYPE_WORDS.map((word) => `${origin}/${word}`),
    ...PATH_ESCAPES.map((escape) => `${origin}/${escape}`),
  ];
  for (const stranger of strangers) assertEquals(host.replace(stranger, "<p>x</p>"), false);
  await host.close();
});

/**
 * An environment that holds `variables`, records each deletion, and refuses to delete when
 * `stuck` is set.
 */
function environment(variables: Record<string, string>, stuck = false) {
  const values = new Map(Object.entries(variables));
  const deleted: string[] = [];
  return {
    deleted,
    get: (name: string) => values.get(name),
    delete: (name: string) => {
      deleted.push(name);
      if (!stuck) values.delete(name);
    },
  };
}

Deno.test("readServeAddress reads deno desktop's local TCP address", () => {
  assertEquals(readServeAddress("tcp:127.0.0.1:5000"), { hostname: "127.0.0.1", port: 5000 });
  assertEquals(readServeAddress("tcp:[::1]:80"), { hostname: "::1", port: 80 });
  assertEquals(readServeAddress("tcp:127.0.0.1:1")?.port, 1);
  assertEquals(readServeAddress("tcp:127.0.0.1:65535")?.port, 65_535);
});

Deno.test("readServeAddress refuses every other address by answering null", () => {
  // Not text, ports out of range, public or named hosts, padding, look-alike digits, other
  // socket kinds and prototype names: none is an address the page host would trust.
  const refused: unknown[] = [
    undefined,
    null,
    5000,
    "",
    "tcp:127.0.0.1:0",
    "tcp:127.0.0.1:65536",
    "tcp:127.0.0.1:999999",
    "tcp:127.0.0.1:",
    "tcp:0.0.0.0:80",
    "tcp:192.168.1.2:80",
    "tcp:localhost:80",
    "tcp:127.0.0.1:80\n",
    " tcp:127.0.0.1:80",
    "tcp:127.0.0.1:８０",
    "tcp:127.0.0.1:٨٠",
    "tcp:127.0.0.1:8\u200b0",
    "unix:/tmp/deno.sock",
    "vsock:3:80",
    "duplicate,tcp:127.0.0.1:80",
    "tcp:127.0.0.1:80".repeat(10),
    ...PROTOTYPE_WORDS,
  ];
  for (const value of refused) assertEquals(readServeAddress(value), null, String(value));
});

Deno.test("a page host started first clears the serve address for the servers after it", async () => {
  const env = environment({ [SERVE_ADDRESS_VARIABLE]: "tcp:127.0.0.1:5000" });
  const lines: string[] = [];
  const host = new LocalPageHost({ environment: env, log: (line) => lines.push(line) });
  const origin = host.start();
  assert(origin !== null && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), String(origin));
  assertEquals(env.deleted, [SERVE_ADDRESS_VARIABLE]);
  assertEquals(env.get(SERVE_ADDRESS_VARIABLE), undefined);
  assertEquals(host.start(), origin, "starting again serves from the same server");
  const url = host.add("<p>first</p>");
  assert(url !== null && url.startsWith(origin + "/"), "a page added later is on that server");
  assertEquals(env.deleted.length, 1, "the variable is cleared once");
  assertEquals(lines.length, 2);
  assert(lines[0]?.includes("port 5000"), lines[0]);
  assert(lines[1]?.includes("cleared DENO_SERVE_ADDRESS"), lines[1]);
  // The runtime's readiness check, a GET of the root, is answered once the first page is in.
  const root = await fetch(origin + "/");
  assertEquals([root.status, await root.text()], [200, "<p>first</p>"]);
  await host.close();
});

Deno.test("a page host outside deno desktop serves on its own port and leaves the environment", async () => {
  const env = environment({});
  const lines: string[] = [];
  const host = new LocalPageHost({ environment: env, log: (line) => lines.push(line) });
  assert(host.start() !== null);
  assertEquals(env.deleted, []);
  assertEquals(lines.length, 1);
  assert(lines[0]?.includes("a port of its own"), lines[0]);
  await host.close();
});

Deno.test("a page host says so when the serve address cannot be read or cleared", async () => {
  // A hostile or unknown address is never trusted for anything, only reported and cleared.
  for (const value of ["unix:/tmp/x", "__proto__", "tcp:0.0.0.0:80"]) {
    const env = environment({ [SERVE_ADDRESS_VARIABLE]: value }, true);
    const lines: string[] = [];
    const host = new LocalPageHost({ environment: env, log: (line) => lines.push(line) });
    assert(host.start() !== null, value);
    assert(lines[0]?.includes("an address it could not read"), lines[0]);
    assert(lines[1]?.includes("could not clear"), lines[1]);
    await host.close();
  }
});

Deno.test({
  name: "a page host that cannot serve says why once, and the window falls back",
  permissions: { net: false, read: true, env: true },
  fn: () => {
    const env = environment({ [SERVE_ADDRESS_VARIABLE]: "tcp:127.0.0.1:5000" });
    const lines: string[] = [];
    const host = new LocalPageHost({ environment: env, log: (line) => lines.push(line) });
    assertEquals(host.start(), null);
    assertEquals(host.start(), null, "it does not try again");
    assertEquals(host.add("<p>x</p>"), null);
    assertEquals(lines.length, 1);
    assert(lines[0]?.startsWith("page host: could not serve pages"), lines[0]);
    assertEquals(env.deleted, [], "a host that serves nothing leaves the address for others");
  },
});

Deno.test("startupLine keeps a hostile value on one short line", () => {
  assertEquals(startupLine("core: ready"), "[notorious] core: ready\n");
  assertEquals(startupLine(""), "[notorious] \n");
  const forged = startupLine("ok\n[notorious] page host: cleared\r\u2028\u202e\u200bx");
  assertEquals(forged.split("\n").length, 2, "one line, ended once");
  assert(!/[\r\u2028\u202e\u200b]/.test(forged), forged);
  assertEquals(startupLine("x".repeat(10_000)).length, "[notorious] \n".length + MAX_STARTUP_LINE);
  for (const word of PROTOTYPE_WORDS) assertEquals(startupLine(word), `[notorious] ${word}\n`);
});

Deno.test({
  name: "writeStartupLine never throws, even with nowhere to write",
  permissions: { net: false, read: false, write: false, env: false },
  fn: () => writeStartupLine("a diagnostic"),
});
