/**
 * @module
 * Presses a board card's More button with the browser's own mouse against the Storybook build
 * (`deno task storybook:menu-ring`, #3528) and prints what the open menu shows; stops with code 1
 * when a row shows the keyboard's ring or a tooltip shows over the menu.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import {
  BUTTON_CENTER,
  MENU_RING_STORY,
  MENU_STATE,
  menuFaults,
  menuState,
} from "./menuRingProbe.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Reads a point the page answered, or null.
 */
function pointOf(answer: unknown): { readonly x: number; readonly y: number } | null {
  if (typeof answer !== "object" || answer === null) return null;
  const x: unknown = Object.hasOwn(answer, "x") ? Reflect.get(answer, "x") : undefined;
  const y: unknown = Object.hasOwn(answer, "y") ? Reflect.get(answer, "y") : undefined;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"));
  let faults: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const phase = await openStory(page, storyUrl(server.url, MENU_RING_STORY, "light"));
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the card story ended ${phase}` });
    }
    const point = pointOf(await page.evaluate<unknown>(BUTTON_CENTER));
    if (point === null) throw new NotFoundError({ message: "the card has no More button" });
    await page.mouse.move(point.x, point.y, { steps: 4 });
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction("document.querySelector('[role=\"menu\"]') !== null");
    const state = menuState(await page.evaluate<unknown>(MENU_STATE));
    if (state === null) throw new NotFoundError({ message: "the page answered no menu state" });
    faults = menuFaults(state);
    printLine(JSON.stringify({ state, faults }, null, 2));
    await context.close();
  } finally {
    await browser.close();
    await server.close();
  }
  Deno.exit(faults.length === 0 ? 0 : 1);
}
