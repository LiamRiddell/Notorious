/**
 * @module
 * Scrolls Home's grid and list at 1,000 boards against the Storybook build (`deno task
 * storybook:home-scroll`, #3528) and prints its report; `--enforce` stops with code 1 when the
 * 95th percentile page frame exceeds `home.scroll.frame`. `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import {
  HOME_SCROLL_STORIES,
  type HomeScrollReading,
  homeScrollReading,
  homeScrollReport,
} from "./homeScrollProbe.ts";
import { cpuSlowdownOf, probePage } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Opens each scroll story and reads what its play published.
 */
export async function runHomeScroll(
  headless: boolean,
  cpuSlowdown = 1,
): Promise<{
  readonly report: Record<string, unknown>;
  readonly passes: boolean;
}> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const readings: HomeScrollReading[] = [];
    for (const story of Object.values(HOME_SCROLL_STORIES)) {
      if (!ids.includes(story)) {
        throw new NotFoundError({ message: `the build has no story ${story}` });
      }
      const page = await probePage(browser, cpuSlowdown);
      const phase = await openStory(page, storyUrl(server.url, story, "light"));
      if (!storyPassed(phase)) {
        throw new InvalidOperationError({ message: `the Home scroll story ended ${phase}` });
      }
      const published = await page.evaluate<unknown>(
        "globalThis.notoriousHomeScrollProbe ?? null",
      );
      const reading = homeScrollReading(published);
      if (reading === null) {
        throw new NotFoundError({ message: "the Home scroll story published nothing" });
      }
      readings.push(reading);
      await page.close();
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
    );
    const report = homeScrollReport(budgets, readings);
    return { report, passes: report["passes"] === true };
  } finally {
    await browser.close();
    await server.close();
  }
}

if (import.meta.main) {
  const { report, passes } = await runHomeScroll(
    !Deno.args.includes("--headed"),
    cpuSlowdownOf(Deno.args),
  );
  printLine(JSON.stringify(report, null, 2));
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
