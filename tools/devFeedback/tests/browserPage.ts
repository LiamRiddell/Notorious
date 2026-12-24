/// <reference lib="dom" />
/**
 * @module
 * What the overlay's browser tests share: a browser that starts the way the other overlay tests
 * start theirs (null when none can, and the tests are then skipped), and a page that bundles a test
 * entry and serves it with the kit's tokens and styles, including the kit's amendments, so a part
 * looks here as it does in the app. Bundled and served from a temporary folder that `stop` removes.
 */
import { assert } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { KIT_AMENDMENTS_CSS } from "../../../packages/ui/src/kitAmendments.ts";
import {
  isPlaywrightModule,
  launchBrowser,
  type PlaywrightBrowser,
} from "../../../storybook/scripts/storybookPackages.ts";

import { removeWithRetry } from "#test-kit";
const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));

/**
 * Starts a browser the way the other overlay browser tests do; null when none can start, and the
 * tests are then skipped.
 */
export async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  try {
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

/**
 * What the page holds: the entry bundled into it, and the body it is drawn over.
 */
export interface TestPage {
  /**
   * The entry file, relative to the repository.
   */
  readonly entry: string;
  /**
   * The body's markup, placed before the bundled script.
   */
  readonly body: string;
  /**
   * The page's own style, after the kit's.
   */
  readonly style: string;
}

/**
 * Bundles the test page's entry and serves it with the kit's tokens and styles.
 */
export async function servePage(
  page: TestPage,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-overlay-browser-" });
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
      join(REPOSITORY, page.entry),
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
  const html =
    `<!doctype html><html data-theme="light"><head><style>${tokens}${kitStyles}${KIT_AMENDMENTS_CSS}${page.style}</style></head>` +
    `<body style="margin:40px">${page.body}` +
    `<script>${owned}</script><script>${
      script.replaceAll("</script", "<\\/script")
    }</script></body></html>`;
  const server = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}/`,
    stop: async () => {
      await server.shutdown();
      await removeWithRetry(folder);
    },
  };
}
