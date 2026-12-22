/**
 * @module
 * Runs the check on one surface on the workbench: builds it, serves its page, reads its state names
 * from the page, and draws each state in each variant. The variants are Storybook's (light with the
 * walks, the longer pseudo-language, the mirrored one, dark and narrow), named the same so a report
 * reads alike from either source. The build runs as its own Deno process from the repository's
 * root, where the workspace's names (the kit, Tailwind's page input) resolve, while this module
 * runs from Storybook's install, where Playwright is.
 */
import { array } from "./workbenchValues.ts";
import { FormatError, read } from "../core/validation.ts";
import type { PlaywrightPage } from "../../../storybook/scripts/storybookPackages.ts";
import { serveFolder } from "../../../storybook/scripts/staticServer.ts";
import { openNotoriousBrowser } from "../adapters/notorious/browser.ts";
import { NOTORIOUS_CONFIGURATION } from "../adapters/notorious/configuration.ts";
import type { CheckReport, CheckTarget, CheckVariant } from "../core/engine.ts";
import { runCheck } from "../core/engine.ts";
import { outputWithin, STEP_DEADLINE } from "./commandWithin.ts";
import { DEFAULT_PAGE_LIMITS, guardPage, withDeadline } from "../core/deadline.ts";

/**
 * A terminal's color codes, which the workbench build's error words carry and a report should not.
 * (The build runs in its own process, so this file keeps its own copy rather than import it.)
 */
const COLOR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/**
 * The workbench's variants and the theme and language each draws in.
 */
export const WORKBENCH_VARIANTS: readonly (CheckVariant & { theme: string; language: string })[] =
  Object.freeze([
    { name: "light", viewport: { w: 1200, h: 900 }, probes: true, theme: "light", language: "en" },
    {
      name: "long-text",
      viewport: { w: 1200, h: 900 },
      probes: false,
      theme: "light",
      language: "en-XA",
    },
    {
      name: "mirrored",
      viewport: { w: 1200, h: 900 },
      probes: false,
      mirrors: "light",
      theme: "light",
      language: "ar-XB",
    },
    { name: "dark", viewport: { w: 1200, h: 900 }, probes: false, theme: "dark", language: "en" },
    {
      name: "narrow",
      viewport: { w: 800, h: 600 },
      probes: false,
      theme: "light",
      language: "en-XA",
    },
  ]);

/**
 * Builds the workbench for the surface in `folder` in a Deno process of its own and answers the folder
 * its page is in. A build that fails is refused with its own words, the bundler's for a surface
 * that does not compile, and one that hangs is stopped at its deadline with a `TimeoutError`.
 */
export async function buildInProcess(folder: string): Promise<string> {
  const root = pathOfFileUrl(new URL("../../../", import.meta.url));
  const script = pathOfFileUrl(new URL("./buildWorkbench.ts", import.meta.url));
  // The build runs bundling and Tailwind in turn, so it gets their two steps' time and a margin.
  const result = await outputWithin(
    Deno.execPath(),
    {
      args: ["run", "-A", script, folder],
      cwd: root,
      stdout: "piped",
      stderr: "piped",
    },
    "building the workbench",
    STEP_DEADLINE * 2 + 30_000,
  );
  const words = new TextDecoder().decode(result.success ? result.stdout : result.stderr);
  if (!result.success) {
    throw new FormatError({ message: words.replace(COLOR_CODES, "").slice(-4_000) });
  }
  return words.trim().split(/\r?\n/).pop() ?? "";
}

/**
 * The disk path of a file URL, with a Windows drive letter's leading slash removed.
 */
export function pathOfFileUrl(url: URL): string {
  return decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, "$1");
}

/**
 * The address of a folder as a file URL ending in a slash, for serving.
 */
export function folderUrl(folder: string): URL {
  const slashed = folder.replaceAll("\\", "/");
  const withEnd = slashed.endsWith("/") ? slashed : `${slashed}/`;
  return new URL(`file:///${withEnd.replace(/^\/+/, "")}`);
}

/**
 * Opens a workbench page and waits until it marks itself ready.
 */
async function workbenchReady(page: PlaywrightPage, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  await page.waitForFunction("globalThis.__workbenchReady === true", undefined, {
    timeout: 30_000,
  });
}

/**
 * A state of the surface as a check target.
 */
function stateTarget(base: string, state: string): CheckTarget {
  return {
    id: state,
    url: (variant) => {
      const named = WORKBENCH_VARIANTS.find((candidate) => candidate.name === variant.name);
      const query = new URLSearchParams({
        state,
        theme: named?.theme ?? "light",
        language: named?.language ?? "en",
      });
      return `${base}/index.html?${query}`;
    },
  };
}

/**
 * Builds and checks the surface in `folder` in the named variants, with pictures in
 * `.workbench/pictures`, within `deadline` milliseconds for the check of every state.
 */
export async function runWorkbench(
  folder: string,
  variantNames: readonly string[],
  probes: boolean,
  deadline: number,
): Promise<CheckReport> {
  const output = await buildInProcess(folder);
  const pictures = `${output}/pictures`;
  await Deno.mkdir(pictures, { recursive: true });
  const server = serveFolder(folderUrl(output));
  const browser = await openNotoriousBrowser(workbenchReady);
  const limits = DEFAULT_PAGE_LIMITS;
  try {
    // The page that lists the states has the same deadlines as every page of the run.
    const opened = withDeadline(browser.newPage({ w: 1200, h: 900 }), limits.open, "a new page");
    const first = guardPage(await opened, limits);
    await first.open(`${server.url}/index.html?state=`);
    const states = read(array, await first.evaluate("globalThis.__workbenchStates"), "states");
    await first.close();
    // Each state is a target of its own, drawn alone in every variant asked for.
    return await runCheck({
      browser,
      targets: states.map((state) => stateTarget(server.url, state)),
      variants: WORKBENCH_VARIANTS
        .filter((variant) => variantNames.includes(variant.name))
        .map((variant) => ({ ...variant, probes: variant.probes && probes })),
      configuration: NOTORIOUS_CONFIGURATION,
      pictures,
      focusStops: 30,
      pointerControls: 16,
      deadline,
    });
  } finally {
    await browser.close();
    await server.close();
  }
}
