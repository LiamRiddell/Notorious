import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import {
  isPlaywrightModule,
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../../storybook/scripts/storybookPackages.ts";
import { FEEDBACK_MARKER } from "../marker.ts";

import { removeWithRetry } from "#test-kit";
const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));

/**
 * Starts a browser the way the Storybook scripts do and, when their package is not installed, from
 * Playwright's own package by name. Null when no browser can start, so the test is skipped.
 */
async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  try {
    // A name held in a variable, so the lock file never records a package only this fallback uses.
    const name = "npm:playwright@1.63.0";
    const module: unknown = await import(name);
    if (!isPlaywrightModule(module)) return null;
    const path = Deno.env.get("NOTORIOUS_STORYBOOK_CHROMIUM");
    return await module.chromium.launch(
      path === undefined
        ? { channel: "msedge", headless: true }
        : { executablePath: path, headless: true },
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

const browser = await startBrowser();

/**
 * The overlay's shadow root, as script text to run in the page.
 */
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;

/**
 * Bundles the test page's entry and serves it with a full window canvas as the stand-in board.
 */
async function servePage(): Promise<{ url: string; stop: () => Promise<void> }> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-canvas-browser-" });
  const output = join(folder, "page.js");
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
      join(REPOSITORY, "tools/devFeedback/tests/canvasBrowserEntry.ts"),
    ],
    stdout: "null",
    stderr: "null",
  }).output();
  assert(bundled.success, "the test page bundles");
  const tokens = await Deno.readTextFile(join(REPOSITORY, "packages/ui/tokens/tokens.css"));
  const script = await Deno.readTextFile(output);
  const page = `<!doctype html><html data-theme="light"><head><style>${tokens}</style></head>` +
    `<body style="margin:0;height:100vh;position:relative"><canvas id="board" style="position:absolute;inset:0;width:100%;height:100%"></canvas>` +
    `<script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;
  const server = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () => new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }),
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}/`,
    stop: async () => {
      await server.shutdown();
      await removeWithRetry(folder);
    },
  };
}

/**
 * Runs a script in the page and answers what it returns, after a short wait for the page to settle.
 */
async function run<Result>(page: PlaywrightPage, script: string): Promise<Result> {
  const result = await page.evaluate<Result>(script);
  await new Promise((resolve) => setTimeout(resolve, 60));
  return result;
}

const frame =
  "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))";
const press = (code: string) =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "${code}", key: "${code}", bubbles: true, composed: true }))`;
const clickAt = (x: number, y: number) =>
  `window.dispatchEvent(new MouseEvent("click", { clientX: ${x}, clientY: ${y}, bubbles: true, cancelable: true }))`;
const hoverAt = (x: number, y: number) =>
  `window.dispatchEvent(new PointerEvent("pointermove", { clientX: ${x}, clientY: ${y}, bubbles: true }))`;
const send = (text: string) =>
  `(() => { const f = ${SHADOW}.querySelector(".box textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(f, ${
    JSON.stringify(text)
  }); f.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true })); f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true })); })()`;

/**
 * The pin boxes drawn now: left, top and width.
 */
const pins =
  `[...${SHADOW}.querySelectorAll(".pin")].map((pin) => { const box = pin.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, missing: pin.dataset.missing === "true" }; })`;

Deno.test({
  name:
    "canvas items in a browser: a click on the canvas picks the item the board names, a hostile answer is refused, pins follow pan and zoom at one size, a deleted item is marked",
  ignore: browser === null,
  fn: async () => {
    const served = await servePage();
    const context = await browser?.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    try {
      await page.goto(served.url);
      await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      await run(page, press("KeyF"));

      // Hover outlines the item from its rectangle and names it; pointing at nothing outlines the canvas.
      await run(page, hoverAt(150, 150));
      await run(page, frame);
      const outline = await run<{ left: string; width: string; label: string }>(
        page,
        `(() => { const h = ${SHADOW}.querySelector(".highlight"); const t = ${SHADOW}.querySelector(".tag"); return { left: h.style.left, width: h.style.width, label: t.textContent }; })()`,
      );
      assertEquals(outline, { left: "100px", width: "200px", label: "stickyNote Hello" });

      // A click picks the sticky: the capture holds its id, kind, boxes and the canvas as the element.
      await run(page, clickAt(150, 150));
      await run(page, send("Make it yellow"));
      await run(page, "new Promise((resolve) => setTimeout(resolve, 200))");
      const first = await run<
        {
          item: { id: string; type: string; boardId: string; board: { x: number } };
          tag: string;
          box: { x: number; y: number; width: number; height: number };
        }
      >(
        page,
        `(() => { const c = window.harness.submitted[0]; return { item: c.item, tag: c.element.tag, box: c.element.box }; })()`,
      );
      assertEquals(first.item.id, "bsticky000001");
      assertEquals(first.item.type, "stickyNote");
      assertEquals(first.item.boardId, "board0000000001");
      assertEquals(first.item.board.x, 100);
      assertEquals(first.tag, "canvas");
      assertEquals(first.box, { x: 100, y: 100, width: 200, height: 100 });

      // A click on empty canvas is a comment on the canvas element, with no item.
      await run(page, clickAt(600, 600));
      await run(page, send("Empty here"));
      await run(page, "new Promise((resolve) => setTimeout(resolve, 200))");
      assertEquals(await run(page, "window.harness.submitted[1].item === undefined"), true);

      // A pick during a pan: the camera moves between the hover and the click; the click asks again.
      await run(page, hoverAt(150, 150));
      await run(page, "window.harness.move(300, 0, 1)");
      await run(page, clickAt(250, 200));
      await run(page, send("After the pan"));
      await run(page, "new Promise((resolve) => setTimeout(resolve, 200))");
      assertEquals(
        await run(page, "window.harness.submitted[2].item.id"),
        "bframe0000002",
        "the click is read against the camera now, not the one at the hover",
      );
      await run(page, "window.harness.move(0, 0, 1)");

      // Hostile answers: a script shaped id, a huge text and a wrong shape each leave a plain canvas comment.
      for (
        const hostile of [
          `{ id: "<img src=x onerror=alert(1)>", type: "note" }`,
          `{ id: "__proto__", type: "note", board: 1 }`,
          `"just text"`,
          `{ id: "ok", type: "note", board: { x: 0, y: 0, width: 1, height: 1 }, screen: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1, visible: true, title: "x".repeat(5000), text: "", parent: null, locked: false, collapsed: false }`,
        ]
      ) {
        await run(page, `window.harness.override.answer = ${hostile}`);
        const before = await run<number>(page, "window.harness.submitted.length");
        await run(page, clickAt(150, 150));
        await run(page, send("Hostile"));
        await run(page, "new Promise((resolve) => setTimeout(resolve, 200))");
        assertEquals(
          await run(page, `window.harness.submitted[${before}].item === undefined`),
          true,
          `refused: ${hostile.slice(0, 40)}`,
        );
      }
      await run(page, "window.harness.override.answer = undefined");

      // Pins: a thread on the sticky follows the camera and holds its size at every zoom.
      await run(page, press("KeyF"));
      await run(
        page,
        `window.harness.items.push({ id: "fb-000001-abcdef", number: 1, status: "open", generation: 0, receivedAt: "2026-12-06T10:00:00.000Z", kind: "comment", text: "Make it yellow", capture: { ...window.harness.submitted[0], comment: "Make it yellow" }, history: [], eventCount: 0 }); window.harness.overlay.refresh()`,
      );
      await run(page, frame);
      const resting = await run<{ x: number; y: number; width: number; missing: boolean }[]>(
        page,
        pins,
      );
      assertEquals(resting.length, 1);
      assertEquals(resting[0]?.width, 24);
      await run(page, "window.harness.move(-50, -30, 2)");
      await run(page, frame);
      const moved = await run<{ x: number; y: number; width: number; missing: boolean }[]>(
        page,
        pins,
      );
      assertEquals(moved[0]?.width, 24, "the pin holds its size at every zoom");
      // The pin sits above the sticky's end corner (the canvas draws words at the start corner that the page cannot read), 8 over the element.
      assertEquals(Math.round(moved[0]?.x ?? 0), 612);
      assertEquals(Math.round(moved[0]?.y ?? 0), 228);
      assertEquals(moved[0]?.missing, false);

      // The item is deleted: the pin stays at its saved place and is marked, and nothing throws.
      await run(page, "window.harness.blocks.splice(0, 1); window.harness.move(0, 0, 1)");
      await run(page, frame);
      const gone = await run<{ missing: boolean }[]>(page, pins);
      assertEquals(gone[0]?.missing, true);
    } finally {
      await page.close();
      await served.stop();
    }
  },
});
