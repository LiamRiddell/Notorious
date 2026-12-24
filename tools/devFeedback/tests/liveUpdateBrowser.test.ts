import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import {
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../../storybook/scripts/storybookPackages.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { type FeedbackServer, startFeedbackServer } from "../server.ts";

import { removeWithRetry } from "#test-kit";
/**
 * The thread-update test (owner feedback 11): the real server, the real overlay bundle, a real
 * browser page that marks itself as a live page (`notoriousDevLive`) and a stand-in for the agent
 * that writes to the real store. The thread the owner is reading must show the agent's final note
 * and the fixed state by itself, whether the server's answers come back in order or not, and after
 * the live channel has reloaded the page under it.
 */
const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;
const FINAL_NOTE = "Moved the title bar items after Search.";

async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

const browser = await startBrowser();

/**
 * Bundles the overlay the way `deno task feedback:bundle` does, answering the file's path.
 */
async function bundleOverlay(folder: string): Promise<string> {
  const output = join(folder, "overlay.js");
  const bundled = await new Deno.Command("deno", {
    args: [
      "bundle",
      "--config",
      join(REPOSITORY, "deno.json"),
      "--platform",
      "browser",
      "--format",
      "iife",
      "--output",
      output,
      join(REPOSITORY, "tools/devFeedback/overlay/main.ts"),
    ],
    stdout: "null",
    stderr: "null",
  }).output();
  assert(bundled.success, "the overlay bundles");
  return output;
}

/**
 * A page like the dev page: the live client's flag, a stand-in for the answers the server gives
 * (`window.holdNextList` holds the answer to the next list request for that many milliseconds
 * after the server has made it, as a slow disk or a busy machine would), and the overlay script.
 */
function pageFor(overlayUrl: string): string {
  const shim = `window.notoriousDevLive = true;
window.holdNextList = 0;
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const isList = String(input).endsWith("/items") && (!init || !init.method || init.method === "GET");
  const answer = await realFetch(input, init);
  const hold = isList ? window.holdNextList : 0;
  if (hold > 0) {
    window.holdNextList = 0;
    await new Promise((resolve) => setTimeout(resolve, hold));
  }
  return answer;
};`;
  return `<!doctype html><html data-theme="light"><head></head><body style="margin:0">` +
    `<div id="app">The app</div><script>${shim}</script>` +
    `<script src="${overlayUrl}"></script></body></html>`;
}

const READ_THREAD = `(() => {
  // Only a thread that is open counts: the list's rows also quote the last line said.
  const log = ${SHADOW}.querySelector(".dock .thread-view .log");
  return log === null ? "" : log.textContent;
})()`;

/**
 * Starts a server, a page and a browser page, and opens the panel on a new thread.
 */
async function openThread(): Promise<{
  server: FeedbackServer;
  page: PlaywrightPage;
  id: string;
  stop: () => Promise<void>;
}> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-live-update-" });
  const overlayPath = await bundleOverlay(folder);
  const server = await startFeedbackServer({ root: join(folder, "store"), overlayPath });
  const pageServer = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () =>
      new Response(pageFor(`${server.url}/overlay.js?token=${server.token}`), {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  );
  const context = await browser?.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context?.newPage();
  assert(page !== undefined);
  // Everything started is stopped, in order, even when a step fails and the test never gets a handle.
  const stop = async () => {
    await context?.close();
    await server.close();
    await pageServer.shutdown();
    await removeWithRetry(folder);
  };
  try {
    const item = await server.handler.store.addMessage("Move the title bar items after Search");
    await server.handler.refresh();
    await page.goto(`http://127.0.0.1:${pageServer.addr.port}/`);
    await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
    await page.evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "KeyP", key: "P", bubbles: true, composed: true }))`,
    );
    const open =
      `[...${SHADOW}.querySelectorAll(".nui-list-row__hit")].find((button) => button.textContent.includes("Move the title bar"))`;
    await page.waitForFunction(`!!${open}`, undefined, { timeout: 5_000 });
    await page.evaluate(`${open}.click()`);
    return { server, page, id: item.id, stop };
  } catch (error) {
    // The setup failed: clean up what was started, then let the failure through.
    await stop();
    throw error;
  }
}

/**
 * The agent's steps as the dev loop writes them, ending with the fix.
 */
async function playAgent(server: FeedbackServer, id: string, gap: number): Promise<number> {
  const { store } = server.handler;
  const wait = () => new Promise((resolve) => setTimeout(resolve, gap));
  await store.claim(id, "claude-dev-loop");
  await store.addToThread(id, "progress", "agent", "Reading your request");
  await wait();
  await store.addToThread(id, "progress", "agent", "Checks: format passed, lint passed");
  await store.addToThread(id, "progress", "agent", "Waiting for the page to update");
  await wait();
  const fixedAt = Date.now();
  await store.fix(id, `${FINAL_NOTE}\nFiles touched: packages/app/src/titleBar.tsx.`);
  return fixedAt;
}

/**
 * Waits until the thread shows the final note and answers how long after `since` that was.
 */
async function shownAfter(page: PlaywrightPage, since: number): Promise<number> {
  await page.waitForFunction(
    `(${READ_THREAD}).includes(${JSON.stringify(FINAL_NOTE)})`,
    undefined,
    { timeout: 4_000, polling: 25 },
  );
  return Date.now() - since;
}

Deno.test({
  name: "live page: the open thread shows the agent's final note by itself, within a second",
  ignore: browser === null,
  fn: async () => {
    const run = await openThread();
    try {
      const fixedAt = await playAgent(run.server, run.id, 300);
      const delay = await shownAfter(run.page, fixedAt);
      Deno.stdout.writeSync(
        new TextEncoder().encode(`thread update after fix, live page, in order: ${delay} ms\n`),
      );
      assert(delay < 1_000, `the note took ${delay} ms`);
      const text = await run.page.evaluate<string>(READ_THREAD);
      assert(text.includes("Fixed") || text.includes("fixed"), "the thread says it is fixed");
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "live page: a list answer that arrives late never hides the final note",
  ignore: browser === null,
  fn: async () => {
    const run = await openThread();
    try {
      const { store } = run.server.handler;
      await store.claim(run.id, "claude-dev-loop");
      await store.addToThread(run.id, "progress", "agent", "Reading your request");
      await new Promise((resolve) => setTimeout(resolve, 400));
      // The next list answer is made now, with the thread still being worked on, and delivered late.
      await run.page.evaluate("window.holdNextList = 1500");
      await store.addToThread(run.id, "progress", "agent", "Waiting for the page to update");
      await new Promise((resolve) => setTimeout(resolve, 400));
      const fixedAt = Date.now();
      await store.fix(run.id, `${FINAL_NOTE}\nFiles touched: packages/app/src/titleBar.tsx.`);
      await shownAfter(run.page, fixedAt);
      // Let the late answer arrive; the thread must still show the final note.
      await new Promise((resolve) => setTimeout(resolve, 1_800));
      const text = await run.page.evaluate<string>(READ_THREAD);
      assert(text.includes(FINAL_NOTE), `the late answer replaced the final note: ${text}`);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "live page: after the live channel reloads the page, the same thread is open with the note",
  ignore: browser === null,
  fn: async () => {
    const run = await openThread();
    try {
      const { store } = run.server.handler;
      await store.claim(run.id, "claude-dev-loop");
      await store.addToThread(run.id, "progress", "agent", "Waiting for the page to update");
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The live client reloads the tab when the build changes, as the agent's last edit does.
      // The reload starts after the evaluation returns, so the call is not cut off by it.
      await run.page.evaluate("setTimeout(() => location.reload(), 0)");
      await run.server.handler.store.fix(run.id, `${FINAL_NOTE}\nFiles touched: none.`);
      await run.page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      await run.page.waitForFunction(
        `(${READ_THREAD}).includes(${JSON.stringify(FINAL_NOTE)})`,
        undefined,
        { timeout: 4_000, polling: 25 },
      );
      const text = await run.page.evaluate<string>(READ_THREAD);
      assertEquals(text.includes("Move the title bar items after Search"), true);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "live page: close the browser",
  ignore: browser === null,
  fn: async () => {
    await browser?.close();
  },
});
