/**
 * @module
 * Measures the time from saving a one component TSX change to the open page showing it, with hot
 * apply on and off (docs/architecture/dev-feedback.md, Hot apply, ADR-0641). It starts a real
 * `deno task page:dev` on a spare port with a scratch data folder, opens the page in a real browser,
 * saves a one word change (`from` becomes `to` in the file, and `shown` is the word the page then shows) in a component the page shows, and polls the page every 5 ms until the
 * new word is there. With hot apply off the page reloads onto the new build, as it did before; with
 * it on the component is swapped in place and the page is never reloaded, which the harness checks
 * with a marker the reload would erase. It edits and restores one file in the checkout it runs in,
 * so run it only in a checkout of your own.
 *
 * ```text
 * deno run --allow-read --allow-write --allow-run --allow-env --allow-net --allow-sys \
 *   tools/devLoop/measureHot.ts <on|off> <file> <from> <to> <shown> [rounds] [port]
 * deno run ... tools/devLoop/measureHot.ts probe
 * ```
 *
 * ```mermaid
 * flowchart LR
 *   Harness -->|save one file| Checkout
 *   Checkout --> Dev[page:dev]
 *   Dev -->|patch, or reload| Browser
 *   Browser -->|word shown| Harness
 * ```
 */
import { fromFileUrl, join } from "@std/path";
import { HOT_NOTE_KEY } from "../devLive/hotEvents.ts";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  TimeoutError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../storybook/scripts/storybookPackages.ts";
import { printLine } from "../terminal.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

async function sleep(ms: number): Promise<void> {
  await new Promise((done) => setTimeout(done, ms));
}

async function isUp(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`);
    await response.body?.cancel();
    return response.ok;
  } catch (error) {
    // The server is not listening yet, which is the answer; any other failure is not.
    return fallbackWhenExpected(error, false, TypeError);
  }
}

/**
 * Stops the page server and everything it started. `deno task` leaves its children running when it
 * is killed, so the whole tree goes.
 */
async function killTree(pid: number): Promise<void> {
  const command = Deno.build.os === "windows"
    ? new Deno.Command("taskkill", {
      args: ["/pid", String(pid), "/T", "/F"],
      stdout: "null",
      stderr: "null",
    })
    : new Deno.Command("pkill", { args: ["-P", String(pid)], stdout: "null", stderr: "null" });
  await command.output();
}

/**
 * The median of `values`.
 */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

/**
 * Asks the page every `stepMs` until `condition` is true. The page's policy forbids evaluating
 * strings, which `waitForFunction` does, so this asks with `evaluate`; a question asked while the
 * page reloads is asked again.
 */
async function poll(page: PlaywrightPage, condition: string, timeoutMs: number, stepMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate<boolean>(condition)) return;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Execution context was destroyed")) {
        throw error;
      }
    }
    await sleep(stepMs);
  }
  throw new TimeoutError({ message: `the page never reached: ${condition}` });
}

async function waitUp(port: number): Promise<boolean> {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    if (await isUp(port)) return true;
    await sleep(500);
  }
  return false;
}

/**
 * What the build and the page were doing when a save never showed, so a harness that waits for
 * nothing says why.
 */
async function diagnose(page: PlaywrightPage): Promise<void> {
  const generated = join(ROOT, "apps", "desktop", "ui", "generated");
  for (const name of ["page.status.json", "page.hot.json"]) {
    const text = await Deno.readTextFile(join(generated, name)).catch((error: unknown) =>
      fallbackWhenExpected(error, "(none)", Deno.errors.NotFound)
    );
    printLine(`${name}: ${text.slice(0, 300)}`);
  }
  await sleep(1_000);
  printLine(await page.evaluate<string>(`document.body.innerText.slice(0, 200)`));
  printLine(await page.evaluate<string>(`String(sessionStorage.getItem("${HOT_NOTE_KEY}"))`));
}

/**
 * One save's reading: what the page shows is `shown` after the first save of a pair and not after
 * the second; the time is from the write to the page showing it.
 */
interface Reading {
  readonly ms: number;
  readonly inPlace: boolean;
  readonly note: string;
}

/**
 * Saves the file `rounds` times, alternating `from` to `to` and back, and reads each.
 */
async function measure(
  page: PlaywrightPage,
  path: string,
  edit: { readonly from: string; readonly to: string; readonly shown: string },
  rounds: number,
): Promise<Reading[]> {
  const readings: Reading[] = [];
  for (let round = 0; round < rounds; round++) {
    const forward = round % 2 === 0;
    await page.evaluate<void>(`window.hotMarker = ${round + 1}`);
    const before = await Deno.readTextFile(path);
    const text = before.replace(forward ? edit.from : edit.to, forward ? edit.to : edit.from);
    const began = Date.now();
    await Deno.writeTextFile(path, text);
    // The word the page shows is there after the first save and gone after the second.
    const seen = `(document.body?.innerText.includes(${JSON.stringify(edit.shown)}) ?? false)`;
    try {
      await poll(page, forward ? seen : `document.body !== null && !${seen}`, 30_000, 5);
    } catch (error) {
      await diagnose(page);
      throw error;
    }
    const ms = Date.now() - began;
    const inPlace = await page.evaluate<boolean>(`window.hotMarker === ${round + 1}`);
    // The reason a reload happened, which the live client leaves in session storage.
    const note = await page.evaluate<string>(
      `String(sessionStorage.getItem("${HOT_NOTE_KEY}")) + " / hot runtime: " + typeof window.notoriousHot`,
    );
    readings.push({ ms, inPlace, note });
    // Let the rebuild and any reload settle before the next save.
    await sleep(6_000);
  }
  return readings;
}

/**
 * Starts `deno task page:dev` on `port` with hot apply as `mode` says and a scratch data folder.
 */
function startPageServer(mode: string, port: number, data: string): Deno.ChildProcess {
  return new Deno.Command(Deno.execPath(), {
    args: ["task", "page:dev"],
    cwd: ROOT,
    env: {
      NOTORIOUS_PAGE_PORT: String(port),
      NOTORIOUS_DEV_HOT: mode === "off" ? "off" : "on",
      NOTORIOUS_DEV_DATA: data,
      NOTORIOUS_PAGE_TRACE: "on",
    },
    stdout: "null",
    stderr: "null",
  }).spawn();
}

/**
 * Opens the page in a browser and waits until it shows something.
 */
async function openPage(browser: PlaywrightBrowser, port: number): Promise<PlaywrightPage> {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await poll(page, `(document.body?.innerText.length ?? 0) > 20`, 60_000, 200);
  return page;
}

async function main(): Promise<void> {
  // Read the arguments, start the dev page, open it in a browser, then measure each save.
  const mode = Deno.args[0] ?? "probe";
  const [file = "", from = "", to = "", shown = ""] = Deno.args.slice(1, 5);
  const rounds = Number(Deno.args[5] ?? "5");
  const port = Number(Deno.args[6] ?? "47650");
  const data = await Deno.makeTempDir({ prefix: "notorious-measure-hot-" });
  const dev = startPageServer(mode, port, data);
  const browser = await launchBrowser(true);
  const path = join(ROOT, file);
  let original = "";
  try {
    if (!(await waitUp(port))) throw new TimeoutError({ message: "the page server did not start" });
    await sleep(8_000);
    const page = await openPage(browser, port);
    if (mode === "probe") {
      printLine(await page.evaluate<string>(`document.body.innerText.slice(0, 600)`));
      return;
    }
    original = await Deno.readTextFile(path);
    if (!original.includes(from)) {
      throw new InvalidOperationError({ message: "the word is not in the file" });
    }
    const readings = await measure(page, path, { from, to, shown }, rounds);
    const medianMs = median(readings.map((reading) => reading.ms));
    printLine(JSON.stringify({ mode, file, readings, medianMs }));
  } finally {
    if (original !== "") await Deno.writeTextFile(path, original);
    await browser.close().catch((error: unknown) => loggedFallback(error, undefined, "process"));
    await killTree(dev.pid);
    await sleep(2_000);
    await Deno.remove(data, { recursive: true }).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  }
}

if (import.meta.main) await main();
