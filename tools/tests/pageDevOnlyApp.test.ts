/**
 * @module
 * The page for development is only the app: the server sends the bundled page with one source
 * added to its policy and nothing else, and the task that keeps it live starts no program but
 * Deno itself (the bundler, the style build and the page server).
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { answer, decoratePage, type DevelopmentEnds } from "../pageDev.ts";
import {
  assertNoWordOfAnAgent,
  assertRunsOnlyDeno,
  assertStartedNothingElse,
} from "./devPageChecks.ts";
import { ROOT, startDevPage } from "./realDevPage.ts";

const POLICY = "default-src 'none'; script-src 'sha256-abc'; connect-src http://127.0.0.1:9";
const HEAD = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
const HOT = "http://127.0.0.1:5000/dev/hot/";

/**
 * Development ends that serve `html` and decorate it as the real server does.
 */
function endsOf(html: string): DevelopmentEnds {
  return {
    source: { html, second: "" },
    bridgeOf: () => ({
      receive: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
      next: () => Promise.resolve({ cursor: 0, events: [], restart: true }),
    }),
    decorate: (text) => decoratePage(text, 5000),
  };
}

Deno.test("dev page: the page sent is the bundled page with the patch path in its policy and nothing added", async () => {
  const html = `<!doctype html><head>${HEAD}</head><body><div id="root"></div></body>`;
  const sent = await (await answer(new Request("http://127.0.0.1:5000/"), endsOf(html))).text();
  assertEquals(sent, html.replace("'sha256-abc'", `'sha256-abc' ${HOT}`));
  // One source longer, and not one element more.
  assertEquals(sent.length, html.length + HOT.length + 1);
  assertEquals(sent.match(/<script/g), null);
});

Deno.test("dev page: an empty page and a page with no head are sent as they are", () => {
  assertEquals(decoratePage("", 5000), "");
  const headless = `<!doctype html>${HEAD}<p>x</p>`;
  assertEquals(
    decoratePage(headless, 5000),
    headless.replace("'sha256-abc'", `'sha256-abc' ${HOT}`),
  );
  const bare = "<!doctype html><body><p>x</p></body>";
  assertEquals(decoratePage(bare, 5000), bare);
});

Deno.test("dev page: a policy with no script-src gains none, and only the first policy is widened", () => {
  const narrow = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
  assertEquals(decoratePage(narrow, 5000), narrow);
  const twice = `${HEAD}${HEAD}`;
  assertEquals(
    decoratePage(twice, 5000),
    `${HEAD.replace("'sha256-abc'", `'sha256-abc' ${HOT}`)}${HEAD}`,
  );
});

Deno.test("dev page: script-shaped text in the page is passed through unread, and nothing is put before the body ends", () => {
  const hostile =
    `<!doctype html><head>${HEAD}</head><body><script src="/overlay.js?token=${"a".repeat(64)}">` +
    `</script><p>${"x".repeat(100_000)}</p></body>`;
  const sent = decoratePage(hostile, 5000);
  assertEquals(sent, hostile.replace("'sha256-abc'", `'sha256-abc' ${HOT}`));
  assert(sent.endsWith("</p></body>"));
  assertEquals(sent.match(/<script/g)?.length, 1);
});

/**
 * What one real start of the live task gave: every line it printed, and the page it served.
 */
interface Start {
  readonly output: string;
  readonly status: number;
  readonly page: string;
}

/**
 * Runs `deno task page:dev` as `deno.json` spells it, on a machine whose PATH holds no program at
 * all, so no `claude`, until the page is served; then reads the page and stops the task.
 */
async function startWithoutClaude(): Promise<Start> {
  // An empty folder as the whole PATH: no program can be found by name.
  const empty = await Deno.makeTempDir();
  try {
    const served = await startDevPage(ROOT, { PATH: empty });
    try {
      const response = await fetch(served.address);
      return { output: served.output(), status: response.status, page: await response.text() };
    } finally {
      await served.stop();
    }
  } finally {
    await Deno.remove(empty, { recursive: true });
  }
}

let started: Promise<Start> | undefined;

/**
 * The one real start both scenarios read, made the first time either asks.
 */
function theStart(): Promise<Start> {
  started ??= startWithoutClaude();
  return started;
}

Deno.test("Starting it on a machine without the claude command: it starts with no word about an agent, and may run no program it does not need", async () => {
  const start = await theStart();
  assertMatch(start.output, /The app is at http:\/\/127\.0\.0\.1:\d+\//);
  assertNoWordOfAnAgent(start.output);
  await assertRunsOnlyDeno();
});

Deno.test("The development page starts without the claude command: it serves the app, says nothing about a developer agent, and starts no program other than its own page server and bundler", async () => {
  const start = await theStart();
  // It serves the app.
  assertEquals(start.status, 200);
  assert(start.page.startsWith("<!doctype html>"));
  assertMatch(start.page, /<div id="root">/);
  // Its output says nothing about a developer agent.
  assertNoWordOfAnAgent(start.output);
  assertStartedNothingElse(start.output);
});
