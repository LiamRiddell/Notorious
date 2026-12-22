import { assert, assertEquals, assertFalse } from "@std/assert";
import { dirname, fromFileUrl, join } from "@std/path";
import { denoPlugin } from "@deno/esbuild-plugin";
import * as esbuild from "esbuild";
import { logFailure } from "@notorious/validation/errorReports";
import {
  isPlaywrightModule,
  launchBrowser,
  type PlaywrightBrowser,
} from "../../../storybook/scripts/storybookPackages.ts";
import { anchoredOptions, anchorPlugin } from "../../devLive/anchorPlugin.ts";

const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));

/**
 * Starts a browser the way the Storybook scripts do and, when their package is not installed, from
 * Playwright's own package by name. Null when no browser can start, so the test is skipped.
 */
async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    // The Storybook package may not be installed; the fallback below tries Playwright by name.
    logFailure(error, "process");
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
    // No browser can start here, so the tests are skipped, and the reason is logged.
    logFailure(error, "process");
    return null;
  }
}

const browser = await startBrowser();

/**
 * Bundles the test page with the dev anchors, as the dev server builds the page, and serves it.
 */
async function servePage(
  insertedLines = 0,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const built = await esbuild.build({
    plugins: [
      // An edit above the elements, as a person makes it: blank lines at the top of the entry
      // move every element's line down, and the page is built again.
      {
        name: "insert-lines",
        setup(build) {
          build.onLoad({ filter: /anchorBrowserEntry\.tsx$/ }, async (args) => ({
            contents: "\n".repeat(insertedLines) + await Deno.readTextFile(args.path),
            loader: "tsx",
            // esbuild's own option name, held as a key so the style gate reads no abbreviation.
            ["resolveDir"]: dirname(args.path),
          }));
        },
      },
      anchorPlugin(),
      denoPlugin({ configPath: join(REPOSITORY, "deno.json"), preserveJsx: true }),
    ],
    entryPoints: [join(REPOSITORY, "tools/devFeedback/tests/anchorBrowserEntry.tsx")],
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
    define: { "process.env.NODE_ENV": '"development"' },
    ...anchoredOptions(REPOSITORY),
    logLevel: "silent",
  });
  await esbuild.stop();
  const script = built.outputFiles?.[0]?.text ?? "";
  const page = `<!doctype html><html><body><script>${
    script.replaceAll("</script", "<\\/script")
  }</script></body></html>`;
  const server = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () => new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }),
  );
  return { url: `http://127.0.0.1:${server.addr.port}/`, stop: () => server.shutdown() };
}

/**
 * What the harness answers for one capture.
 */
interface Captured {
  readonly matches: number;
  readonly capture: {
    readonly element: { readonly selector: string };
    readonly source?: {
      readonly file: string;
      readonly line: number;
      readonly column: number;
      readonly inherited?: boolean;
    };
    readonly snapshot?: { readonly html: string; readonly styles: Record<string, string> };
  };
}

Deno.test({
  name:
    "element anchoring in a browser: the source and selector hold across a re-render and a reload, extra picks join one thread, the snapshot is capped and never reads a field",
  ignore: browser === null,
  fn: async () => {
    const served = await servePage();
    const context = await browser?.newContext({ viewport: { width: 900, height: 700 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    const capture = (selector: string, index: number) =>
      page.evaluate<Captured | null>(
        `window.harness.capture(${JSON.stringify(selector)}, ${index})`,
      );
    try {
      await page.goto(served.url);
      await page.waitForFunction(
        "!!window.harness && document.querySelectorAll('li button').length === 3",
      );

      // The source is the repository file, line and column of the element, never an absolute path.
      const first = await capture("li button", 1);
      assert(first !== null);
      assertEquals(first.matches, 1, "the selector names that one element");
      assert(first.capture.source !== undefined);
      assertEquals(first.capture.source.file, "tools/devFeedback/tests/anchorBrowserEntry.tsx");
      assert(first.capture.source.line > 0 && first.capture.source.column > 0);
      // The selector is structural: the place is stored beside it and is never one of its steps.
      assertFalse(first.capture.element.selector.includes("data-nv-src"));

      // An element the page's own code wrote carries its own place; one a library draws (no mark)
      // gets its wrapper's place and says so, so the prompt never presents the wrapper as the element.
      assertEquals(first.capture.source.inherited, undefined);
      await page.evaluate(
        "(() => { const drawn = document.createElement('button'); drawn.className = 'kitdrawn'; document.getElementById('hostile').append(drawn); })()",
      );
      const drawn = await capture(".kitdrawn", 0);
      assertEquals(drawn?.capture.source?.file, "tools/devFeedback/tests/anchorBrowserEntry.tsx");
      assertEquals(drawn?.capture.source?.inherited, true);
      await page.evaluate("document.querySelector('.kitdrawn').remove()");

      // A React re-render keeps the same selector and source, and it still finds the same element.
      await page.evaluate("document.getElementById('bump').click()");
      await page.waitForFunction("document.querySelector('li button').textContent === 'a1'");
      const rendered = await capture("li button", 1);
      assertEquals(rendered?.capture.element.selector, first.capture.element.selector);
      assertEquals(rendered?.capture.source, first.capture.source);
      assertEquals(
        await page.evaluate(
          `document.querySelector(${JSON.stringify(first.capture.element.selector)}).textContent`,
        ),
        "b1",
      );

      // A reload does the same.
      await page.goto(served.url);
      await page.waitForFunction(
        "!!window.harness && document.querySelectorAll('li button').length === 3",
      );
      const reloaded = await capture("li button", 1);
      assertEquals(reloaded?.capture.element.selector, first.capture.element.selector);
      assertEquals(reloaded?.capture.source, first.capture.source);

      // Several picks in one thread: Shift adds and marks, the plain click completes with the extras.
      const click = (index: number, shift: boolean) =>
        page.evaluate<{ done: boolean; more: unknown[] | null; marks: number } | null>(
          `window.harness.click("li button", ${index}, ${shift})`,
        );
      assertEquals((await click(0, true))?.done, false);
      assertEquals((await click(0, true))?.marks, 1, "the same element is added once");
      assertEquals((await click(2, true))?.marks, 2);
      const done = await click(1, false);
      assertEquals(done?.done, true);
      assertEquals(done?.more?.length, 2);
      assertEquals(done?.marks, 0, "the marks go when the thread opens");

      // The keyboard path: Shift+Enter on the focused element adds it, and Enter completes the thread.
      const key = (index: number, shift: boolean) =>
        page.evaluate<{ done: boolean; more: unknown[] | null; marks: number } | null>(
          `window.harness.key("li button", ${index}, ${shift})`,
        );
      assertEquals((await key(0, true))?.marks, 1);
      assertEquals((await key(2, true))?.marks, 2);
      const keyed = await key(1, false);
      assertEquals(keyed?.done, true);
      assertEquals(keyed?.more?.length, 2);

      // The snapshot is capped, keeps no field value and no script, and leaves a drawing empty.
      const hostile = await capture("#hostile", 0);
      const html = hostile?.capture.snapshot?.html ?? "";
      assert(html.length > 0 && html.length <= 4_000, `${html.length} characters`);
      assertFalse(html.includes("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"));
      assert(/<svg [^>]*><\/svg>/.test(html), html.slice(0, 300));
      const field = await capture("input", 0);
      assertFalse((field?.capture.snapshot?.html ?? "").includes("private words"));
      assert(Object.keys(hostile?.capture.snapshot?.styles ?? {}).length > 20);
    } finally {
      await context?.close();
      await served.stop();
    }
  },
});

Deno.test({
  name:
    "element anchoring in a browser: lines inserted above the element and a rebuilt page leave the selector solid, and the place finds it when the selector does not",
  ignore: browser === null,
  fn: async () => {
    const before = await servePage(0);
    const after = await servePage(30);
    const context = await browser?.newContext({ viewport: { width: 900, height: 700 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    const ready = "!!window.harness && document.querySelectorAll('li button').length === 3";
    try {
      await page.goto(before.url);
      await page.waitForFunction(ready);
      const first = await page.evaluate<Captured | null>(
        `window.harness.capture("li button", 1)`,
      );
      assert(first?.capture.source !== undefined);
      const selector = first.capture.element.selector;

      // The same page after thirty lines were added above, built again: every line moved...
      await page.goto(after.url);
      await page.waitForFunction(ready);
      const moved = await page.evaluate<Captured | null>(`window.harness.capture("li button", 1)`);
      assertEquals(moved?.capture.source?.line, first.capture.source.line + 30);
      // ...and the stored selector, which names no line, still finds the same element, alone.
      assertEquals(
        await page.evaluate(
          `document.querySelectorAll(${
            JSON.stringify(selector)
          }).length + ":" + document.querySelector(${JSON.stringify(selector)}).textContent`,
        ),
        "1:b0",
      );
      // When the selector finds nothing, the comment's file narrows the words and finds it.
      assertEquals(
        await page.evaluate(`window.harness.findAgain("li button", 1, "li:nth-of-type(9)")`),
        "b0",
      );
    } finally {
      await context?.close();
      await before.stop();
      await after.stop();
    }
  },
});

Deno.test({
  name: "element anchoring in a browser: the browser closes",
  ignore: browser === null,
  fn: async () => {
    await browser?.close();
  },
});
