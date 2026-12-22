/**
 * @module
 * Selects every block of the 10,000 block board with the context toolbar drawn, as Ctrl+A does,
 * under the browser's CPU profiler (#2682): it prints how long the command ran, how many frames
 * and how long the longest was before the toolbar showed, and the functions that spent the most
 * time themselves. Run it against a Storybook built with `STORYBOOK_READABLE_BUILD=1`, whose
 * code is not minified, so the functions have their own names. `--headed` shows the window.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { callersOf, selfTimes } from "./cpuProfileSummary.ts";
import { cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";
import { TOOLBAR_STORY } from "./toolbarProbe.ts";

/**
 * The page's script: selects every block, then draws frames until the toolbar shows with the
 * selection in place, or thirty seconds pass, and answers what it saw.
 */
const SELECT_ALL = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  // The page's size and what one forced layout costs after a style change, before and after.
  const nodes = () => document.getElementsByTagName("*").length;
  const layoutMs = () => {
    document.body.style.setProperty("--probe", String(Math.random()));
    const at = performance.now();
    document.body.getBoundingClientRect();
    return performance.now() - at;
  };
  // Where the page's elements are: the biggest parts of the body, and the biggest parts inside them.
  const census = () => {
    const parts = [];
    const walk = (root, depth) => {
      for (const child of root.children) {
        const size = child.getElementsByTagName("*").length + 1;
        const name = child.tagName.toLowerCase() + (child.id ? "#" + child.id : "") +
          (typeof child.className === "string" && child.className ? "." + child.className.split(" ")[0] : "") +
          [...child.attributes].filter((one) => one.name.startsWith("data-")).slice(0, 2).map((one) => "[" + one.name + "]").join("");
        parts.push({ depth, name, size });
        if (depth < 3 && size > 2000) walk(child, depth + 1);
      }
    };
    walk(document.body, 0);
    return parts.filter((one) => one.size >= 500).sort((one, other) => other.size - one.size).slice(0, 10);
  };
  const before = { nodes: nodes(), layoutMs: layoutMs() };
  const started = performance.now();
  harness.run("board.selection.all", {});
  const ran = performance.now() - started;
  const gaps = [];
  let last = performance.now();
  for (;;) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const now = performance.now();
    gaps.push(now - last);
    last = now;
    if ((harness.toolbar().visible === true && harness.selection().length >= 9000) ||
        now - started > 30000) break;
  }
  return {
    selected: harness.selection().length,
    toolbarShown: harness.toolbar().visible === true,
    commandMs: ran,
    untilToolbarMs: performance.now() - started,
    frames: gaps.length,
    longestFrameMs: Math.max(...gaps),
    before,
    after: { nodes: nodes(), layoutMs: layoutMs(), biggest: census() },
  };
})()`;

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  if (!ids.includes(TOOLBAR_STORY)) {
    throw new NotFoundError({ message: `the build has no story ${TOOLBAR_STORY}` });
  }
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"));
  try {
    const { page, session } = await probeSession(browser, cpuSlowdownOf(Deno.args));
    const phase = await openStory(page, storyUrl(server.url, TOOLBAR_STORY, "light"));
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the story ${TOOLBAR_STORY} ended ${phase}` });
    }
    await session.send("Profiler.enable");
    await session.send("Profiler.setSamplingInterval", { interval: 250 });
    await session.send("Profiler.start");
    const reading = await page.evaluate<unknown>(SELECT_ALL);
    const stopped = await session.send("Profiler.stop");
    const profile = typeof stopped === "object" && stopped !== null
      ? Reflect.get(stopped, "profile")
      : undefined;
    printLine(JSON.stringify(reading, null, 2));
    printLine("select all profile, self time in milliseconds:");
    const rows = selfTimes(profile);
    for (const row of rows) {
      printLine(`  ${row.milliseconds.toFixed(1).padStart(8)}  ${row.name} ${row.where}`);
    }
    // Who called the function that spent the most, so a native call names its caller.
    const [top] = rows;
    if (top !== undefined) {
      printLine(`callers of ${top.name}, the chains it spent the most under:`);
      for (const row of callersOf(profile, top.name)) {
        printLine(`  ${row.milliseconds.toFixed(1).padStart(8)}  ${row.chain.join(" < ")}`);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  Deno.exit(0);
}
