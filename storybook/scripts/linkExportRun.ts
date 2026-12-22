/**
 * @module
 * Runs the export of 1,000 link cards alone against the Storybook build (`deno task
 * storybook:link-export`, 0.31.0 S3) and prints its report; `--enforce` stops with code 1 when the
 * longest page frame passes `export.link-cards.frame`. `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { LINK_EXPORT_STORY, linkExportReading, linkExportReport } from "./linkCardsProbe.ts";
import { cpuSlowdownOf, probePage } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Opens the export story and reads what its play published.
 */
export async function runLinkExport(headless: boolean, cpuSlowdown = 1): Promise<{
  readonly report: Record<string, unknown>;
  readonly passes: boolean;
}> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  if (!ids.includes(LINK_EXPORT_STORY)) {
    throw new NotFoundError({ message: `the build has no story ${LINK_EXPORT_STORY}` });
  }
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const page = await probePage(browser, cpuSlowdown);
    const phase = await openStory(page, storyUrl(server.url, LINK_EXPORT_STORY, "light"));
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the export story ended ${phase}` });
    }
    const reading = linkExportReading(
      await page.evaluate<unknown>("globalThis.notoriousLinkExportProbe ?? null"),
    );
    if (reading === null) {
      throw new NotFoundError({ message: "the export story published nothing" });
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
    );
    const report = linkExportReport(budgets, reading);
    const checked = report["budgets"];
    const passes = Array.isArray(checked) && checked.every((each) => each?.passes === true);
    return { report, passes };
  } finally {
    await browser.close();
    await server.close();
  }
}

if (import.meta.main) {
  const { report, passes } = await runLinkExport(
    !Deno.args.includes("--headed"),
    cpuSlowdownOf(Deno.args),
  );
  printLine(JSON.stringify(report, null, 2));
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
