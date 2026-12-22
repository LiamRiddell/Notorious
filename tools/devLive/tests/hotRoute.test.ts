import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { answer, decoratePage, type DevelopmentEnds, PAGE_DEV_PORT } from "../../pageDev.ts";
import { HotPatches } from "../hotChannel.ts";

const PAGE = "<!doctype html><title>page</title>";

/**
 * Development ends holding patch 42, with the hot patches left out when `hot` is false.
 */
function endsWith(hot: boolean): DevelopmentEnds {
  const patches = new HotPatches();
  patches.accept({ version: 1, id: 42, covers: true, file: "packages/a/src/x.tsx", code: "1;" });
  return {
    source: { html: PAGE, second: "" },
    bridgeOf: () => ({
      receive: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
      next: () => Promise.resolve({ cursor: 0, events: [], restart: true }),
    }),
    ...(hot ? { hot: patches } : {}),
  };
}

/**
 * A request to the development server at `path`.
 */
function get(path: string): Request {
  return new Request(`http://127.0.0.1:${PAGE_DEV_PORT}${path}`);
}

Deno.test("hot route: a kept patch is served as JavaScript and nothing else is", async () => {
  const served = await answer(get("/dev/hot/42.js"), endsWith(true));
  assertEquals(served.status, 200);
  assertStringIncludes(served.headers.get("content-type") ?? "", "text/javascript");
  assertEquals(served.headers.get("cache-control"), "no-store");
  assertEquals(await served.text(), "1;");
  // A patch that is not kept is not found.
  assertEquals((await answer(get("/dev/hot/43.js"), endsWith(true))).status, 404);
});

Deno.test("hot route: hostile ids are not found, whatever they hold", async () => {
  // Every spelling that is not a plain number of up to 16 digits and `.js` must not reach a patch.
  const hostile = [
    "/dev/hot/abc.js",
    "/dev/hot/42",
    "/dev/hot/42.json",
    "/dev/hot/42.js/",
    "/dev/hot/42.js/x",
    "/dev/hot/12345678901234567.js",
    "/dev/hot/00000000000000042.js",
    "/dev/hot/..",
    "/dev/hot/../events",
    "/dev/hot/%2e%2e/page.js",
    "/dev/hot/..%2f..%2fdeno.json",
    "/dev/hot/-42.js",
    "/dev/hot/4.2.js",
    "/dev/hot/42%00.js",
    "/dev/hot/%34%32.js",
    "/dev/hot/",
    "/dev/hot",
    "/dev/hot/__proto__.js",
    "/dev/hot/constructor.js",
  ];
  for (const path of hostile) {
    const reply = await answer(get(path), endsWith(true));
    assert(reply.status === 404 || reply.status === 400, `${path} answered ${reply.status}`);
    assert(!(await reply.text()).includes("1;"), `${path} served a patch`);
  }
});

Deno.test("hot route: with hot apply left out, even a valid id is not found", async () => {
  const reply = await answer(get("/dev/hot/42.js"), endsWith(false));
  assertEquals(reply.status, 404);
  assertEquals(await reply.text(), "not found");
});

Deno.test("hot route: only a GET reads a patch", async () => {
  const request = new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/dev/hot/42.js`, {
    method: "POST",
    body: "{}",
  });
  const reply = await answer(request, endsWith(true));
  assert(reply.status !== 200);
  assert(!(await reply.text()).includes("1;"));
});

const POLICY =
  "default-src 'none'; script-src 'sha256-abc' http://127.0.0.1:9/app.js; connect-src http://127.0.0.1:9";
const HTML =
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><body><p>x</p></body>`;

/**
 * The policy a page's text carries.
 */
function policyOf(html: string): string {
  return /content="([^"]*)"/.exec(html)?.[1] ?? "";
}

/**
 * The text of directive `name` in `policy`.
 */
function directive(policy: string, name: string): string {
  return policy.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name} `)) ??
    "";
}

Deno.test("decorate: without the feedback tool the policy gains the patch path in script-src alone", () => {
  const html = decoratePage(HTML, 5000, null);
  const policy = policyOf(html);
  assertStringIncludes(directive(policy, "script-src"), "http://127.0.0.1:5000/dev/hot/");
  // The path, not the origin: the rest of the policy is as it was.
  assert(!directive(policy, "script-src").includes("http://127.0.0.1:5000 "));
  assertEquals(directive(policy, "connect-src"), "connect-src http://127.0.0.1:9");
  assertEquals(directive(policy, "default-src"), "default-src 'none'");
  assert(!html.includes("overlay.js"));
});

Deno.test("decorate: with the feedback tool the overlay's origin is added after the patch path", () => {
  const html = decoratePage(HTML, 5000, { origin: "http://127.0.0.1:6000", token: "a".repeat(32) });
  const policy = policyOf(html);
  assertStringIncludes(directive(policy, "script-src"), "http://127.0.0.1:5000/dev/hot/");
  assertStringIncludes(directive(policy, "script-src"), "http://127.0.0.1:6000");
  assertStringIncludes(directive(policy, "connect-src"), "http://127.0.0.1:6000");
  assertStringIncludes(html, "/overlay.js");
});

Deno.test("decorate: a page with no policy is not given one, and the page text is kept", () => {
  const bare = "<!doctype html><body><p>x</p></body>";
  assertEquals(decoratePage(bare, 5000, null), bare);
  assertStringIncludes(
    decoratePage(bare, 5000, { origin: "http://127.0.0.1:6000", token: "b".repeat(32) }),
    "<p>x</p>",
  );
});
