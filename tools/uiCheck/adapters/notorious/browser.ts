/**
 * @module
 * The check's browser for Notorious: Edge through the Playwright that Storybook's install holds
 * (ADR-0020), drawn with SwiftShader so pictures match the screenshot tool's, at a device scale
 * of 1. A page waits until it is ready by a script the caller names: a story's settled phase for
 * Storybook, or the workbench's ready mark. A failure of the browser library comes back as an
 * `IOError` with the library's error as its cause, so the engine can name what it expects.
 */
import { browserCall, type CheckBrowser, type CheckPage } from "../../core/browser.ts";
import {
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../../../storybook/scripts/storybookPackages.ts";
import { SCREENSHOT_RENDERER } from "../../../../storybook/scripts/screenshots.ts";

/**
 * How a page knows it is ready after it is opened.
 */
export type Readiness = (page: PlaywrightPage, url: string) => Promise<void>;

/**
 * Wraps one Playwright page as a check page.
 */
function checkPageOf(
  page: PlaywrightPage,
  close: () => Promise<void>,
  ready: Readiness,
): CheckPage {
  return {
    open: (url) => browserCall("opening the page", () => ready(page, url)),
    evaluate: (script) => browserCall("a script", () => page.evaluate<unknown>(script)),
    pressKey: (key) =>
      browserCall("a key press", async () => {
        await page.keyboard.down(key);
        await page.keyboard.up(key);
      }),
    pointerMove: (x, y) => browserCall("a pointer move", () => page.mouse.move(x, y)),
    pointerDown: () => browserCall("a pointer press", () => page.mouse.down()),
    pointerUp: () => browserCall("a pointer release", () => page.mouse.up()),
    screenshot: (path) =>
      browserCall("a picture", async () => {
        const picture = await page.screenshot({ animations: "disabled", caret: "hide" });
        await Deno.writeFile(path, picture);
      }),
    close: () => browserCall("closing the page", close),
  };
}

/**
 * Opens the check's browser. Each page gets its own context, so the window size, the language and
 * the color scheme are the page's own.
 */
export async function openNotoriousBrowser(
  ready: Readiness,
  headless = true,
): Promise<CheckBrowser> {
  const browser: PlaywrightBrowser = await launchBrowser(headless, SCREENSHOT_RENDERER);
  return {
    newPage: async (viewport) => {
      const context = await browserCall("a new page", () =>
        browser.newContext({
          viewport: { width: viewport.w, height: viewport.h },
          deviceScaleFactor: 1,
          timezoneId: "UTC",
          locale: "en-US",
        }));
      const page = await browserCall("a new page", () => context.newPage());
      return checkPageOf(page, () => context.close(), ready);
    },
    close: () => browser.close(),
  };
}
