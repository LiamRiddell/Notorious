/**
 * @module
 * Runs Home's Starred only toggle at 1,000 boards against the Storybook build (`deno task
 * storybook:home-starred`, #3068) and prints its report; `--enforce` stops with code 1 when the
 * longest page frame exceeds `home.starred-toggle.frame`. `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { HOME_TOGGLE_STORY, homeToggleReading, homeToggleReport } from "./homeToggleProbe.ts";
import { cpuSlowdownOf, probePage } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Opens the Home toggle story and reads what its play published.
 */
export async function runHomeToggle(
  headless: boolean,
  cpuSlowdown = 1,
): Promise<{
  readonly report: Record<string, unknown>;
  readonly passes: boolean;
}> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(HOME_TOGGLE_STORY)) {
    throw new NotFoundError({
      message: `the build has no story ${HOME_TOGGLE_STORY}`,
    });
  }
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const page = await probePage(browser, cpuSlowdown);
    const phase = await openStory(
      page,
      storyUrl(server.url, HOME_TOGGLE_STORY, "light"),
    );
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({
        message: `the Home toggle story ended ${phase}`,
      });
    }
    const published = await page.evaluate<unknown>(
      "globalThis.notoriousHomeToggleProbe ?? null",
    );
    const reading = homeToggleReading(published);
    if (reading === null) {
      throw new NotFoundError({
        message: "the Home toggle story published nothing",
      });
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(
        new URL("../../benchmarks/budgets.json", import.meta.url),
      ),
    );
    const report = homeToggleReport(budgets, reading);
    const passes = report["passes"] === true;
    return { report, passes };
  } finally {
    await browser.close();
    await server.close();
  }
}

if (import.meta.main) {
  const { report, passes } = await runHomeToggle(
    !Deno.args.includes("--headed"),
    cpuSlowdownOf(Deno.args),
  );
  printLine(JSON.stringify(report, null, 2));
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
