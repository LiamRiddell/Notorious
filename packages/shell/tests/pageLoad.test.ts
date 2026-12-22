/**
 * @module
 * When a window's own page has loaded (#1584): a blank page's load before it is logged for what it
 * is and waited past, the page's own load settles the watch and is logged with its address, a
 * blank load followed by no other is asked again and logged honestly, and a page that cannot be
 * asked still settles it. Hostile: answers that are not the script's, an address too long, a
 * blank page in capitals and loads that keep coming after the watch settled.
 */
import { assert, assertEquals } from "@std/assert";
import {
  isBlankOrigin,
  LOADED_PAGE_SCRIPT,
  readLoadedPage,
  watchPageLoad,
} from "../src/pageLoad.ts";

const PAGE = { ok: true, value: { origin: "http://127.0.0.1:41234", bindings: "object" } };
const BLANK = { ok: true, value: { origin: "about://", bindings: "undefined" } };

/**
 * A window whose page answers each ask with the next of `answers` (the last one again once they
 * run out; an Error is thrown), recording every script it was asked to run.
 */
function fakeWindow(answers: readonly unknown[]) {
  const asked: string[] = [];
  let next = 0;
  const window = Object.assign(new EventTarget(), {
    executeJs: (script: string) => {
      asked.push(script);
      const answer = answers[Math.min(next++, answers.length - 1)];
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    load: () => window.dispatchEvent(new Event("load")),
  });
  return { window, asked };
}

/**
 * Whether `promise` has settled after the queued work has run.
 */
async function settledYet(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true));
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

Deno.test("page load: the page's own load settles it and names where it came from", async () => {
  const { window, asked } = fakeWindow([PAGE]);
  const lines: string[] = [];
  const loaded = watchPageLoad(window, (line) => lines.push(line), 50);
  assertEquals(await settledYet(loaded), false, "nothing before a load");
  window.load();
  assert(await settledYet(loaded));
  assertEquals(asked, [LOADED_PAGE_SCRIPT]);
  assertEquals(lines, [
    "window: page loaded from http://127.0.0.1:41234; window.bindings is object",
  ]);
});

Deno.test("page load: a blank page's load first is logged for what it is and waited past", async () => {
  const { window } = fakeWindow([BLANK, PAGE]);
  const lines: string[] = [];
  const loaded = watchPageLoad(window, (line) => lines.push(line), 5_000);
  window.load();
  assertEquals(await settledYet(loaded), false, "a blank page is not the page");
  window.load();
  assert(await settledYet(loaded));
  assertEquals(lines, [
    "window: a blank page (about://) loaded first; waiting for the page itself",
    "window: page loaded from http://127.0.0.1:41234; window.bindings is object",
  ]);
});

Deno.test("page load: a blank load and no other is asked again and said plainly", async () => {
  // The page arrived without a load event of its own: the second ask finds it.
  const arrived = fakeWindow([BLANK, PAGE]);
  const lines: string[] = [];
  const loaded = watchPageLoad(arrived.window, (line) => lines.push(line), 10);
  arrived.window.load();
  await loaded;
  assertEquals(
    lines.at(-1),
    "window: page loaded from http://127.0.0.1:41234; window.bindings is object",
  );
  // The page never came: the log says so rather than claiming a page.
  const never = fakeWindow([BLANK]);
  const said: string[] = [];
  const waited = watchPageLoad(never.window, (line) => said.push(line), 10);
  never.window.load();
  await waited;
  assertEquals(
    said.at(-1),
    "window: page loaded from about://; window.bindings is undefined, and no other load came",
  );
});

Deno.test("page load: a page that cannot be asked still settles it, with why", async () => {
  const { window } = fakeWindow([new Error("the window is gone")]);
  const lines: string[] = [];
  const loaded = watchPageLoad(window, (line) => lines.push(line), 10);
  window.load();
  await loaded;
  assertEquals(lines, [
    "window: page loaded, but could not be asked about its bindings (Error: the window is gone)",
  ]);
});

Deno.test("page load: loads after it settled are not asked about or logged again", async () => {
  const { window, asked } = fakeWindow([PAGE]);
  const lines: string[] = [];
  const loaded = watchPageLoad(window, (line) => lines.push(line), 10);
  window.load();
  window.load();
  await loaded;
  window.load();
  await settledYet(loaded);
  assertEquals(lines.length, 1);
  assert(asked.length <= 2, "a load already being asked about may finish, and nothing after");
});

Deno.test("page load: hostile: answers that are not the script's, long addresses, capitals", () => {
  assertEquals(readLoadedPage(null), { origin: "?", bindings: "?" });
  assertEquals(readLoadedPage({ ok: false, value: PAGE.value }), { origin: "?", bindings: "?" });
  assertEquals(readLoadedPage({ origin: 5, bindings: {} }), { origin: "?", bindings: "?" });
  const inherited = Object.create({ origin: "http://evil.example" });
  assertEquals(readLoadedPage(inherited).origin, "?", "an inherited field is not the page's");
  assertEquals(readLoadedPage({ origin: "x".repeat(500), bindings: "y".repeat(50) }), {
    origin: "x".repeat(80),
    bindings: "y".repeat(20),
  });
  assert(isBlankOrigin("about://"));
  assert(isBlankOrigin("ABOUT:"));
  assertEquals(isBlankOrigin("http://127.0.0.1:41234"), false);
  assertEquals(isBlankOrigin("data:"), false, "a page loaded as a data: URL is the page");
  assertEquals(isBlankOrigin("?"), false);
});
