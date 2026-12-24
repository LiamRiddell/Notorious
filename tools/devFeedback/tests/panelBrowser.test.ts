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
 * Bundles the test page's entry and serves it with the kit's tokens and styles; answers the address
 * and a stop. The page holds its own React, kit and icon set on `window`, as the app does.
 */
async function servePage(): Promise<{ url: string; stop: () => Promise<void>; folder: string }> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-panel-browser-" });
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
      join(REPOSITORY, "tools/devFeedback/tests/browserEntry.ts"),
    ],
    stdout: "null",
    stderr: "null",
  }).output();
  assert(bundled.success, "the test page bundles");
  const tokens = await Deno.readTextFile(join(REPOSITORY, "packages/ui/tokens/tokens.css"));
  const kitStyles = await Deno.readTextFile(join(REPOSITORY, "packages/ui/src/kit/bundle.css"));
  const script = await Deno.readTextFile(output);
  const owned =
    `window.React = window.pageReact = { owner: "page" }; window.Nui = window.pageKit = { owner: "page" }; window.NuiIconSet = window.pageIcons = { owner: "page" };`;
  const page =
    `<!doctype html><html data-theme="light"><head><style>${tokens}${kitStyles}</style></head>` +
    `<body style="margin:0"><div id="app"><button id="target">Target</button></div>` +
    `<script>${owned}</script>` +
    `<script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;
  const server = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () => new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }),
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}/`,
    folder,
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

const wait = (page: PlaywrightPage, ms: number) =>
  run(page, `new Promise((resolve) => setTimeout(resolve, ${ms}))`);
const press = (code: string, extra = "altKey: true, shiftKey: true") =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { ${extra}, code: "${code}", key: "${code}", bubbles: true, composed: true }))`;
/**
 * The element in the overlay with this accessible name.
 */
const named = (name: string) =>
  `${SHADOW}.querySelector(${JSON.stringify(`[aria-label="${name}"]`)})`;
/**
 * The first element matching `selector` in the overlay whose text starts with `text`.
 */
const withText = (selector: string, text: string) =>
  `[...${SHADOW}.querySelectorAll(${
    JSON.stringify(selector)
  })].find((element) => element.textContent.startsWith(${JSON.stringify(text)}))`;
const openRow = (text: string) => `${withText(".nui-list-row__hit", text)}.click()`;
const field = `${SHADOW}.querySelector(".dock textarea")`;
const setField = (words: string) =>
  `(() => { const field = ${field}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ${
    JSON.stringify(words)
  }); field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true })); })()`;
const enter =
  `${field}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }))`;
const KEPT_EVENTS = ["keydown", "keyup", "keypress", "paste", "copy", "cut"];
const bodyMargin = "getComputedStyle(document.body).marginInlineEnd";

/**
 * Opens a page of the served test, waits for the overlay to start and answers it with a stop that
 * closes it and the server.
 */
async function openPage(
  waitFor: string,
): Promise<{ page: PlaywrightPage; finish: () => Promise<void> }> {
  const served = await servePage();
  const context = await browser?.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context?.newPage();
  assert(page !== undefined);
  await page.goto(served.url);
  await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
  await page.waitForFunction(waitFor);
  return {
    page,
    finish: async () => {
      await context?.close();
      await served.stop();
    },
  };
}

Deno.test({
  name:
    "panel in a browser: the shortcut pushes the page, collapse restores it, a reply goes to its thread, one send, focus kept",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(`!!${SHADOW}.querySelector(".pin")`);
    try {
      assertEquals(await run(page, bodyMargin), "0px", "closed: the page is not pushed");
      await run(page, press("KeyP"));
      assertEquals(await run(page, bodyMargin), "360px", "Alt+Shift+P opens and pushes the page");
      await wait(page, 300);
      assert(
        await run(page, `${SHADOW}.querySelectorAll(".nui-list-row").length >= 2`),
        "the inbox is drawn by the kit's list rows",
      );
      await run(page, `${named("Collapse")}.click()`);
      assertEquals(await run(page, bodyMargin), "0px", "collapse puts the page back");

      // Reply targeting: an open thread owns the composer, a send goes to that thread, a plain one is a message.
      await run(page, press("KeyP"));
      await wait(page, 300);
      await run(page, openRow("Save"));
      assertEquals(
        await run(page, `${field}.placeholder`),
        "Reply to Claude",
        "an open thread owns the composer",
      );
      await run(page, setField("Thanks"));
      // A double Enter sends once.
      await run(page, `${enter}; ${enter}`);
      await wait(page, 400);
      assertEquals(
        await run(page, "window.harness.calls"),
        ["reply:fb-000001-abcdef:Thanks"],
        "one reply, to the chosen thread",
      );
      await run(page, `${named("Back to all threads")}.click()`);
      await wait(page, 300);
      await run(page, setField("Hello"));
      await run(page, enter);
      await wait(page, 400);
      assertEquals(await run(page, "window.harness.calls.at(-1)"), "message:Hello");

      // Filters show on the list with their counts, and a pressed one keeps focus through the redraw.
      assertEquals(
        await run(page, `${withText("[role=radio]", "All")}.textContent`),
        "All2",
        "the count is beside the filter",
      );
      await run(page, `${withText("[role=radio]", "Fixed")}.focus()`);
      await run(page, `${withText("[role=radio]", "Fixed")}.click()`);
      assertEquals(
        await run(page, `${SHADOW}.activeElement?.textContent ?? ""`),
        "Fixed0",
        "pressing a filter keeps focus on it",
      );
      await run(page, `${withText("[role=radio]", "All")}.click()`);

      // No filter is drawn inside a thread.
      await run(page, openRow("A word"));
      assertEquals(await run(page, `${SHADOW}.querySelectorAll("[role=radiogroup]").length`), 0);

      // A free message can be set aside, and then no longer counts toward the badge.
      await run(page, `${named("Back to all threads")}.click()`);
      await wait(page, 300);
      assert(
        await run(page, `${SHADOW}.querySelector(".inbox-head").textContent.includes("2 waiting")`),
      );
      await run(page, openRow("A word"));
      await run(page, `${named("Set aside")}.click()`);
      await wait(page, 400);
      await run(page, `${named("Back to all threads")}.click()`);
      await wait(page, 300);
      assert(
        await run(page, `${SHADOW}.querySelector(".inbox-head").textContent.includes("1 waiting")`),
      );

      // The arrow keys move the panel's edge: Left widens a panel at the end side.
      const before = await run<string>(page, bodyMargin);
      await run(
        page,
        `${SHADOW}.querySelector("[data-resizer]").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, composed: true }))`,
      );
      const widened = parseInt(await run<string>(page, bodyMargin));
      assert(widened > parseInt(before), `${widened} is wider than ${before}`);

      // Typing in the panel never leaves it: no key, clipboard or input event reaches the app's
      // listeners on the window or the document, in the capture or the bubble phase.
      await run(page, "window.harness.leaked.length = 0");
      for (const type of KEPT_EVENTS) {
        await run(
          page,
          `${field}.dispatchEvent(new KeyboardEvent("${type}", { key: "v", code: "KeyV", bubbles: true, composed: true }))`,
        );
      }
      await run(
        page,
        `${field}.dispatchEvent(new InputEvent("beforeinput", { data: "v", bubbles: true, composed: true }))`,
      );
      assertEquals(await run(page, "window.harness.leaked"), [], "panel typing stays in the panel");

      // Stopping the overlay takes the push off the body and the host out of the page.
      await run(page, "window.harness.overlay.stop()");
      assertEquals(await run(page, bodyMargin), "0px");
      assertEquals(await run(page, `document.body.style.contain`), "");
      assertEquals(await run(page, `document.getElementById("${FEEDBACK_MARKER}")`), null);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "native overlay in a browser: the page's React, kit and icons stay as they were, and the overlay carries its own",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(`!!${SHADOW}.querySelector(".pin")`);
    try {
      assertEquals(
        await run(
          page,
          "window.React === window.pageReact && window.Nui === window.pageKit && window.NuiIconSet === window.pageIcons",
        ),
        true,
        "the page's globals are the page's own after the overlay loads",
      );
      await run(page, press("KeyP"));
      await wait(page, 300);
      // The kit draws the overlay in its shadow tree, with the page's styles copied in.
      assertEquals(
        await run(
          page,
          `${SHADOW}.querySelectorAll(".nui-list-row, .nui-badge, .nui-button").length > 3`,
        ),
        true,
      );
      assertEquals(
        await run(
          page,
          `getComputedStyle(${SHADOW}.querySelector(".nui-list-row")).display !== "inline"`,
        ),
        true,
        "the kit's styles apply inside the shadow tree",
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "native overlay in a browser: an icon button shows its tooltip after a rest and hides it on leaving",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(`!!${SHADOW}.querySelector(".pin")`);
    try {
      // Open the panel, rest the pointer on Collapse, and read the bubble before, during and after.
      await run(page, press("KeyP"));
      await wait(page, 300);
      assertEquals(await run(page, `${SHADOW}.querySelectorAll(".nui-tooltip__bubble").length`), 0);
      const spot = await run<{ x: number; y: number }>(
        page,
        `(() => { const box = ${
          named("Collapse")
        }.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`,
      );
      await page.mouse.move(spot.x, spot.y);
      await wait(page, 800);
      assertEquals(
        await run(page, `${SHADOW}.querySelectorAll(".nui-tooltip__bubble").length`),
        1,
        "the tooltip is shown after the delay",
      );
      await page.mouse.move(5, 5);
      await wait(page, 300);
      assertEquals(await run(page, `${SHADOW}.querySelectorAll(".nui-tooltip__bubble").length`), 0);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "pins in a browser: a scroll pass keeps focus on a pin, Tab reaches the reply field, Escape returns focus to the pin",
  ignore: browser === null,
  fn: async () => {
    const pin = `${SHADOW}.querySelector(".pin")`;
    const popoverField = `${SHADOW}.querySelector(".popover textarea")`;
    const key = (target: string, name: string) =>
      `${target}.dispatchEvent(new KeyboardEvent("keydown", { key: "${name}", bubbles: true, composed: true }))`;
    const { page, finish } = await openPage(`!!${pin}`);
    try {
      // Each pin carries its thread's color slot, which the style sheet turns into the thread's colors.
      assert(/^[1-6]$/.test(String(await run(page, `${pin}.dataset.threadColor`))));
      // A focused pin keeps focus, and stays the same element, across a scroll pass and a page change.
      await run(page, `window.__pin = ${pin}; window.__pin.focus()`);
      await run(
        page,
        `window.dispatchEvent(new Event("scroll")); document.getElementById("app").append(document.createElement("i"))`,
      );
      await run(
        page,
        "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
      assertEquals(
        await run(page, `${SHADOW}.activeElement === window.__pin && ${pin} === window.__pin`),
        true,
        "the pin is the same element and still has focus after a pass",
      );
      // Pressing the pin opens its thread with the reply field focused.
      await run(page, `${pin}.click()`);
      await wait(page, 300);
      assertEquals(
        await run(page, `${SHADOW}.activeElement === ${popoverField}`),
        true,
        "the field is focused",
      );
      // Tab from the pin goes into the thread, though it is not next to the pin in the tree.
      await run(page, `${pin}.focus()`);
      await run(page, key(pin, "Tab"));
      await wait(page, 300);
      assertEquals(
        await run(page, `${SHADOW}.activeElement === ${popoverField}`),
        true,
        "Tab reaches the field",
      );
      // Escape from the field closes the thread and puts focus back on the pin.
      await run(page, key(popoverField, "Escape"));
      await wait(page, 300);
      assertEquals(
        await run(page, `${SHADOW}.activeElement === ${pin}`),
        true,
        "Escape from the field",
      );
      // So does Escape from the Close button, which is not the field.
      await run(page, `${pin}.click()`);
      await wait(page, 300);
      const close = `${SHADOW}.querySelector(".popover [aria-label=Close]")`;
      await run(page, `${close}.focus()`);
      await run(page, key(close, "Escape"));
      await wait(page, 500);
      assertEquals(
        await run(page, `${SHADOW}.querySelector(".popover") === null`),
        true,
        "it closed",
      );
      assertEquals(
        await run(page, `${SHADOW}.activeElement === ${pin}`),
        true,
        "Escape from Close",
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "panel in a browser: an older list that arrives late never replaces the newer one, and a shown tab reads the list again",
  ignore: browser === null,
  fn: async () => {
    const state = `${SHADOW}.querySelector(".pin").dataset.state`;
    const { page, finish } = await openPage(`!!${SHADOW}.querySelector(".pin")`);
    try {
      assertEquals(await run(page, state), "open");
      // Two lists are asked for, the first answered late. Between them the agent finishes: the
      // first list, read before the fix, is the older one and arrives last.
      await run(page, "window.harness.delays.push(500, 0)");
      // Not awaited: the first answer is still on its way when the second is asked for.
      await run(page, "void window.harness.overlay.refresh()");
      await run(
        page,
        `(() => { const item = window.harness.items[0]; item.status = "fixed"; item.note = "Done."; item.history.push({ kind: "fixed", by: "agent", text: "Done.", at: "2026-12-06T10:05:00.000Z" }); })()`,
      );
      await run(page, "void window.harness.overlay.refresh()");
      await wait(page, 800);
      assertEquals(await run(page, state), "ready", "the final state stays after the late answer");
      // A tab shown again reads the list: a change made while it was hidden appears.
      await run(
        page,
        `(() => { window.harness.items[0].status = "reopened"; Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); })()`,
      );
      await wait(page, 200);
      assertEquals(await run(page, state), "open", "showing the tab refreshed the list");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name: "panel in a browser: close the browser",
  ignore: browser === null,
  fn: async () => {
    await browser?.close();
  },
});
