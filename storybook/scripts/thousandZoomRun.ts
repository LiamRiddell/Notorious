/**
 * @module
 * Pans and zooms the plain board of 1,000 blocks alone against the Storybook build and prints its
 * frame rates (#1730): a small runner that needs only the probe's own parts (`probePage`,
 * `measureStyledStory`), so it can be copied beside an older commit to find which change slowed
 * the zoom. `--cpu-slowdown=4` slows the processor and `--headed` shows the window. Where the
 * zoom's frames go is `linkPanRun.ts --profile`.
 */
import { printLine } from "../../tools/printing.ts";
import { cpuSlowdownOf, probePage, THOUSAND_STORY } from "./performanceProbe/probeSetup.ts";
import { measureStyledStory } from "./performanceProbe/storyReports.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { storyIds } from "./storyPages.ts";

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"));
  try {
    const page = await probePage(browser, cpuSlowdownOf(Deno.args));
    const run = await measureStyledStory(page, server.url, ids, THOUSAND_STORY);
    printLine(JSON.stringify({ pan: run?.pan.frames, zoom: run?.zoom.frames }, null, 2));
  } finally {
    await browser.close();
    await server.close();
  }
  Deno.exit(0);
}
