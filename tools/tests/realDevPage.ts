/**
 * @module
 * The real development page for tests: `deno task page:dev` as `deno.json` spells it, started from
 * the checkout or from a copy of it whose files a test may save, and a browser that opens what it
 * serves. Nothing here stands in for the page server, the live updates or the app.
 *
 * ```mermaid
 * flowchart LR
 *   Copy["copyOfTheRepository"] --> Task["startDevPage: deno task page:dev"]
 *   Task --> Open["openDevPage: a browser tab on the app"]
 *   Save["savePart: a file of the copy"] --> Task
 * ```
 */
import { assert, assertNotEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { fieldsOf, read, text } from "@notorious/validation";
import { KvAppState } from "@notorious/vault";
import { removeWithRetry } from "../folderRetry.ts";
import { CoreBridge, waitUntil } from "../launchMedia/coreBridge.ts";
import type { MediaBrowser, MediaContext, MediaPage } from "../launchMedia/playwrightLoader.ts";

/**
 * The checkout the tests run from.
 */
export const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The longest the first build may take before the start counts as failed.
 */
const START_LIMIT_MS = 240_000;

/**
 * The longest a saved change may take to be built and served.
 */
export const BUILD_LIMIT_MS = 120_000;

/**
 * A development page that is being served.
 */
export interface DevPage {
  readonly address: string;
  /**
   * Everything the task has printed so far.
   */
  readonly output: () => string;
  /**
   * Stops the task and removes its data.
   */
  readonly stop: () => Promise<void>;
}

/**
 * A port nothing listens on now, with the one after it very likely free for the app's own endpoint.
 */
function freePort(): number {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  listener.close();
  return port;
}

/**
 * Reads `stream` into `lines` until it ends.
 */
async function collect(stream: ReadableStream<Uint8Array>, lines: string[]): Promise<void> {
  const decoder = new TextDecoder();
  for await (const chunk of stream) lines.push(decoder.decode(chunk, { stream: true }));
}

/**
 * An app data folder in which the person has turned the check for updates off. The page server asks
 * GitHub for the newest release, and its toast would cover the board's card on the days there is one.
 */
async function dataWithoutUpdates(): Promise<string> {
  const data = await Deno.makeTempDir();
  const state = await KvAppState.open(data);
  await state.setSetting("preference.updates", "off");
  state.close();
  return data;
}

/**
 * Runs `deno task page:dev` as `deno.json` spells it in `root`, with data of its own, and answers
 * once the page is served. `env` is added to the task's environment.
 */
export async function startDevPage(
  root: string,
  env: Readonly<Record<string, string>> = {},
): Promise<DevPage> {
  const config: unknown = JSON.parse(await Deno.readTextFile(join(root, "deno.json")));
  const task: unknown = Reflect.get(Object(Reflect.get(Object(config), "tasks")), "page:dev");
  assert(typeof task === "string" && task.startsWith("deno run "));
  const data = await dataWithoutUpdates();
  const port = freePort();
  const child = new Deno.Command(Deno.execPath(), {
    args: task.split(" ").slice(1),
    cwd: root,
    env: { ...env, NOTORIOUS_PAGE_PORT: String(port), NOTORIOUS_DEV_DATA: data },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const lines: string[] = [];
  const reading = Promise.all([collect(child.stdout, lines), collect(child.stderr, lines)]);
  let ended = false;
  void child.status.then(() => ended = true);
  const stop = async () => {
    if (!ended) child.kill("SIGTERM");
    await child.status;
    // The page server holds the same output, so its end says that it has stopped too.
    await reading;
    await removeWithRetry(data);
  };
  // Wait for the line that says the app is served, an early end, or the limit.
  const deadline = Date.now() + START_LIMIT_MS;
  while (!lines.join("").includes("The app is at") && !ended && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 200));
  }
  if (!lines.join("").includes("The app is at")) {
    await stop();
    throw new Error(`the development page did not start:\n${lines.join("")}`);
  }
  return { address: `http://127.0.0.1:${port}/`, output: () => lines.join(""), stop };
}

/**
 * The folders the page is built and served from.
 */
const COPIED_FOLDERS: readonly string[] = ["packages", "apps", "tools"];

/**
 * Folders of the copied ones the page is not built from.
 */
const LEFT_OUT = new Set(["node_modules", "dist", "tests", "stories"]);

/**
 * Copies what lies in `from` to `to`, without the folders the page is not built from and without
 * the checkout's own built page.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  const copies: Promise<void>[] = [];
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    if (entry.isFile) copies.push(Deno.copyFile(source, join(to, entry.name)));
    if (!entry.isDirectory || LEFT_OUT.has(entry.name)) continue;
    if (source === join(ROOT, "apps", "desktop", "ui", "generated")) continue;
    copies.push(copyFolder(source, join(to, entry.name)));
  }
  await Promise.all(copies);
}

/**
 * Makes a copy of the repository that a test may save files in. Its packages from npm are the
 * checkout's own, by a link.
 */
export async function copyOfTheRepository(): Promise<string> {
  const root = await Deno.realPath(await Deno.makeTempDir());
  for (const folder of COPIED_FOLDERS) await copyFolder(join(ROOT, folder), join(root, folder));
  for (const file of ["deno.json", "deno.lock"]) {
    await Deno.copyFile(join(ROOT, file), join(root, file));
  }
  await Deno.symlink(join(ROOT, "node_modules"), join(root, "node_modules"), { type: "junction" });
  return root;
}

/**
 * Removes a copy of the repository: the link first, so nothing of the checkout is reached by it.
 */
export async function removeCopy(root: string): Promise<void> {
  await Deno.remove(join(root, "node_modules"));
  await removeWithRetry(root);
}

/**
 * Saves `edit` of the file at `path` of the copy at `root`, as an editor would, and refuses an edit
 * that changes nothing.
 */
export async function savePart(
  root: string,
  path: string,
  edit: (source: string) => string,
): Promise<void> {
  const file = join(root, ...path.split("/"));
  const source = await Deno.readTextFile(file);
  const edited = edit(source);
  assertNotEquals(edited, source, `${path} no longer holds what the test edits`);
  await Deno.writeTextFile(file, edited);
}

/**
 * Runs in every tab before the page's own scripts. Counts the page's loads, keeps what the console
 * is told across them, and keeps the name of every event the page listens for.
 */
const WATCHING = `(() => {
  const kept = (name) => sessionStorage.getItem("test." + name);
  sessionStorage.setItem("test.loads", String(Number(kept("loads") ?? 0) + 1));
  for (const level of ["log", "info", "warn", "error"]) {
    const tell = console[level];
    console[level] = (...words) => {
      const said = JSON.parse(kept("said") ?? "[]");
      sessionStorage.setItem("test.said", JSON.stringify([...said, words.join(" ").slice(0, 3000)]));
      tell.apply(console, words);
    };
  }
  window.testHeard = new Set();
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    window.testHeard.add(String(type));
    return listen.call(this, type, ...rest);
  };
})()`;

/**
 * One browser tab on the development page.
 */
export interface DevTab {
  readonly context: MediaContext;
  readonly page: MediaPage;
  /**
   * How many times the page has loaded in this tab.
   */
  readonly loads: () => Promise<number>;
  /**
   * Everything the page has told its console, over all its loads.
   */
  readonly said: () => Promise<string[]>;
  readonly close: () => Promise<void>;
}

/**
 * Opens the page at `address` in a tab of its own and waits until the app has drawn something.
 */
export async function openDevPage(browser: MediaBrowser, address: string): Promise<DevTab> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  await context.addInitScript(WATCHING);
  const page = await context.newPage();
  await page.goto(address, { waitUntil: "load", timeout: 60_000 });
  await seen(
    page,
    "the app",
    `typeof window.bindings?.notoriousRequest === "function" &&
      document.getElementById("root").childElementCount > 0`,
  );
  return {
    context,
    page,
    loads: () => page.evaluate<number>(`Number(sessionStorage.getItem("test.loads"))`),
    said: () => page.evaluate<string[]>(`JSON.parse(sessionStorage.getItem("test.said") ?? "[]")`),
    close: () => context.close(),
  };
}

/**
 * Waits until `script` is true on the page. The page may reload meanwhile, and its policy forbids
 * the evaluation Playwright's own wait uses, so this asks again and again.
 */
export async function seen(
  page: MediaPage,
  what: string,
  script: string,
  limit = 60_000,
): Promise<void> {
  await waitUntil(
    what,
    async () => {
      try {
        return await page.evaluate<boolean>(script) ? true : null;
      } catch (error) {
        // A question asked as the page goes away has no answer; the next one asks the new page.
        if (error instanceof Error && /context was destroyed|navigat/i.test(error.message)) {
          return null;
        }
        throw error;
      }
    },
    limit,
    50,
  );
}

const PROJECT = fieldsOf({ created: text({ max: 200 }) });
const BOARD = fieldsOf({ board: text({ max: 200 }) });

/**
 * The board the tests open.
 */
export const BOARD_NAME = "Board of the scenarios";

/**
 * The sticky note on that board.
 */
export const NOTE_ID = "scenario-note";

/**
 * Makes a vault in the folder `location` holding one board with one sticky note, by the commands a
 * person's own gestures run.
 */
export async function makeBoard(
  browser: MediaBrowser,
  address: string,
  location: string,
): Promise<void> {
  const tab = await openDevPage(browser, address);
  const bridge = new CoreBridge(tab.page);
  await bridge.run("app.vault.create", { name: "Scenarios", location });
  const project = read(
    PROJECT,
    await bridge.run("vault.project.create", { name: "Project" }),
    "vault.project.create",
  );
  const made = read(
    BOARD,
    await bridge.run("vault.board.create", { name: BOARD_NAME, parent: project.created }),
    "vault.board.create",
  );
  await bridge.boardRun(made.board, [{
    command: "board.block.add",
    input: {
      block: { id: NOTE_ID, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "A note" },
    },
  }]);
  await tab.close();
}

const AT_HOME = `document.getElementById("home-start-title") !== null`;

/**
 * Shows Home. The app opens again on the board that was open last, so from there this presses Home
 * in the panel, as a person does.
 */
export async function goHome(tab: DevTab): Promise<void> {
  const onBoard = `document.querySelector("[data-board-zoom]") !== null`;
  await seen(tab.page, "Home or a board", `${AT_HOME} || ${onBoard}`);
  if (await tab.page.evaluate<boolean>(AT_HOME)) return;
  await tab.page.getByRole("button", { name: /^Home/ }).first().click({ timeout: 60_000 });
  await seen(tab.page, "Home", AT_HOME);
}

/**
 * Opens the board from Home, as a person does, and waits until its note is drawn. The canvas is
 * there before the board has loaded, and a board that has not loaded has nothing to answer about.
 */
export async function openBoard(tab: DevTab): Promise<void> {
  await goHome(tab);
  await tab.page.getByText(BOARD_NAME, { exact: true }).first().click({ timeout: 60_000 });
  await seen(
    tab.page,
    "the open board",
    `document.querySelector("[data-board-zoom]") !== null &&
      document.querySelector(".nui-canvas canvas") !== null &&
      document.querySelector('[data-block="${NOTE_ID}"]') !== null`,
  );
}
