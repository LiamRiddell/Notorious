/**
 * @module
 * The person of a `@window` scenario (#4159): the app's real page, served over the scenario's
 * core and opened in a browser, used with the pointer and the keyboard and found by role and
 * name. Nothing here asks the core for anything; what the person sees is what the page drew.
 *
 * The browser is the one Storybook's checks use (ADR-0020): the installed Microsoft Edge, or the
 * Chromium at `NOTORIOUS_STORYBOOK_CHROMIUM`. A failing run keeps its trace, a picture of the
 * page and the scenario's words under `.scenario-out/`.
 */
import { join } from "@std/path";
import { type AppCore, PageBridge } from "@notorious/core";
import { IOError } from "@notorious/validation/errors";
import { eventually } from "#test-kit";
import { appPage } from "../../apps/desktop/ui/appPage.ts";
import { PageSource } from "../../apps/desktop/ui/pageSource.ts";
import {
  launchMediaBrowser,
  type MediaBrowser,
  type MediaContext,
  type MediaLocator,
  type MediaPage,
} from "../../tools/launchMedia/playwrightLoader.ts";
import { answer, BINDINGS_SHIM } from "../../tools/pageDev.ts";
import { TabBridges } from "../../tools/pageDevTabs.ts";
import { type Picture, readPicture } from "../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "./gherkin.ts";
import { opensPage, workOf } from "./pageOpening.ts";
import type { OpeningWay, Person } from "./person.ts";
import type { ScenarioRun, Theme } from "./select.ts";
import { undimmedRowsOf } from "./dimming.ts";

/**
 * How long the page is given to show something, in milliseconds.
 */
const SHOWN_MS = 30_000;

/**
 * The window's size, in CSS pixels.
 */
const WINDOW = { width: 1440, height: 900 };

/**
 * Where on the page the first sticky is made, and how far right each next one goes.
 */
const FIRST_SPOT = { x: 520, y: 320 };
const SPOT_STEP = 260;

/**
 * Where failing runs keep what shows why, from the repository's root.
 */
const EVIDENCE_FOLDER = ".scenario-out";

/**
 * A folder name made of `words`: lowercase letters and digits joined by hyphens, so no name in a
 * feature file can point outside the evidence folder.
 */
export function folderName(words: string): string {
  const name = words.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-|-$/g, "");
  return name === "" ? "unnamed" : name;
}

/**
 * Where the failing `run` keeps what shows why, in the repository at `root`. The line is in the
 * name because the rows of an Outline can share theirs, and one would write over the other.
 */
export function evidenceOf(root: string, run: ScenarioRun): string {
  const theme = run.theme === "dark" ? "-dark" : "";
  const { feature, name, line } = run.scenario;
  return join(root, EVIDENCE_FOLDER, folderName(feature), `${folderName(name)}-${line}${theme}`);
}

/**
 * The text of each sticky the page draws, read from the page as a JSON list.
 */
const STICKY_TEXTS = "JSON.stringify([...document.querySelectorAll(" +
  "'[data-block][data-kind=\"sticky\"]')].map((each) => each.textContent ?? ''))";

/**
 * Whether a dialog is drawn with nothing over its middle, where a person would look for it.
 */
const DIALOG_IN_FRONT = "[...document.querySelectorAll('[role=dialog]')].some((each) => { " +
  "const box = each.getBoundingClientRect(); " +
  "return each.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && " +
  "each.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); })";

/**
 * The card a page such as Settings is drawn on, beside the sidebar.
 */
const PAGE_CARD = ".nui-workspace > .nui-lifted";

/**
 * How far apart two pictures are taken to see whether the page still moves, in milliseconds.
 */
const STILL_MS = 100;

let bundled: Promise<void> | null = null;

/**
 * Builds the page's bundle from the code as it is now, once for every window of this run, so a
 * scenario never passes on a page built from older code. Throws `IOError` when the build fails.
 */
export function ensureBundle(root: string): Promise<void> {
  bundled ??= (async () => {
    const { success, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ["task", "bundle"],
      cwd: root,
      stdout: "null",
      stderr: "piped",
    }).output();
    if (!success) {
      const why = new TextDecoder().decode(stderr).trim().slice(-400);
      throw new IOError({ message: `The page did not build: ${why}` });
    }
  })();
  return bundled;
}

/**
 * The app's page served over `core` on a free port of this computer.
 */
interface ServedApp {
  readonly origin: string;
  /**
   * How many requests of the page it has taken so far.
   */
  answered(): number;
  close(): Promise<void>;
}

/**
 * Serves the app's page over `core`, as `deno task page:dev` does without its live reload.
 */
async function servePage(core: AppCore): Promise<ServedApp> {
  let ends: Parameters<typeof answer>[1] | null = null;
  // A page that still asks for something is on its way, however slow the computer (pageOpening.ts).
  let answered = 0;
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => {
      answered++;
      return ends === null ? new Response("starting", { status: 503 }) : answer(request, ends);
    },
  );
  const origin = `http://127.0.0.1:${server.addr.port}`;
  const tabs = new TabBridges(() => new PageBridge(core, { build: () => source.build }));
  const close = async () => {
    tabs.close();
    await server.shutdown();
  };
  // The page is made for the address it is served from, so the server is there before it.
  let source: PageSource;
  try {
    source = await PageSource.open({
      make: (assets) => appPage(assets, { shim: BINDINGS_SHIM, connect: origin }),
    });
  } catch (error) {
    await close();
    throw error;
  }
  ends = { source, bridgeOf: (tab) => tabs.of(tab) };
  return { origin, answered: () => answered, close };
}

/**
 * What a window is opened on: the vault `core` has open, and the board of it called `board`, or
 * Home when that is null. Without `hasVault` it is the first setup, as on a new computer. `scripts`
 * run on the page before the app's own.
 */
export interface WindowPlace {
  readonly root: string;
  readonly core: AppCore;
  readonly hasVault: boolean;
  readonly board: string | null;
  readonly theme: Theme;
  readonly scripts: readonly string[];
}

/**
 * The failure of a step the window has no hands for yet.
 */
function notInWindow(act: string): ScenarioError {
  return new ScenarioError("scenario.invalid", `${act} is not written for the window yet`);
}

/**
 * Sam at the app's page, on the scenario's board or at Home.
 */
export class PagePerson implements Person {
  readonly #app: ServedApp;
  readonly #browser: MediaBrowser;
  readonly #context: MediaContext;
  readonly #page: MediaPage;
  #made = 0;
  #beforePress: Picture | null = null;

  private constructor(
    app: ServedApp,
    browser: MediaBrowser,
    context: MediaContext,
    page: MediaPage,
  ) {
    this.#app = app;
    this.#browser = browser;
    this.#context = context;
    this.#page = page;
  }

  /**
   * Opens the app's page over `place.core` in `place.theme`, and the board named `place.board`,
   * if there is one, from Home as a person presses its card. Whatever was started is closed when it fails.
   */
  static async open(place: WindowPlace): Promise<PagePerson> {
    await ensureBundle(place.root);
    const app = await servePage(place.core);
    let browser: MediaBrowser | null = null;
    try {
      browser = await launchMediaBrowser();
      const context = await browser.newContext({
        viewport: WINDOW,
        deviceScaleFactor: 1,
        colorScheme: place.theme,
      });
      await context.tracing.start({ screenshots: true, snapshots: true });
      for (const script of place.scripts) await context.addInitScript(script);
      const person = new PagePerson(app, browser, context, await context.newPage());
      await person.#opensHome(place);
      if (place.board !== null) await person.#opensBoard(place.board);
      return person;
    } catch (error) {
      await browser?.close();
      await app.close();
      throw error;
    }
  }

  /**
   * Loads the page, waits for Home, or for the first setup, and checks it took the theme.
   */
  async #opensHome({ theme, hasVault }: WindowPlace): Promise<void> {
    const page = this.#page;
    const devtools = await this.#context.newCDPSession(page);
    await opensPage(page, this.#app.origin, {
      answered: () => this.#app.answered(),
      worked: await workOf(devtools),
    });
    const first = hasVault
      ? this.#settingsButton()
      : page.getByRole("button", { name: "Get started", exact: true });
    await first.waitFor({ state: "visible", timeout: SHOWN_MS });
    const dark = await page.evaluate<boolean>(
      "document.documentElement.getAttribute('data-theme') !== 'light' && " +
        "matchMedia('(prefers-color-scheme: dark)').matches",
    );
    if (dark !== (theme === "dark")) {
      throw new ScenarioError("scenario.invalid", `The window did not open in the ${theme} theme`);
    }
  }

  /**
   * The button that opens Settings. Its name ends with its shortcut.
   */
  #settingsButton(): MediaLocator {
    return this.#page.getByRole("button", { name: /^Settings/ }).first();
  }

  /**
   * Opens the board `name` from Home, or stays on it when the app opened on it, as it does after a
   * restart. The board's card is a link; a starting point with the same name is not one.
   */
  async #opensBoard(name: string): Promise<void> {
    const page = this.#page;
    const card = page.getByRole("link", { name, exact: true }).first();
    const board = page.getByRole("main", { name: `Board: ${name}`, exact: true });
    await card.or(board).first().waitFor({ state: "visible", timeout: SHOWN_MS });
    if (await card.count() > 0) await card.click();
    await board.waitFor({ state: "visible", timeout: SHOWN_MS });
    await page.getByRole("button", { name: "Sticky note", exact: true }).first().waitFor({
      state: "visible",
      timeout: SHOWN_MS,
    });
  }

  async stickies(): Promise<string[]> {
    const texts: unknown = JSON.parse(await this.#page.evaluate<string>(STICKY_TEXTS));
    return Array.isArray(texts) ? texts.filter((text) => typeof text === "string") : [];
  }

  /**
   * How many stickies the page draws.
   */
  async #count(): Promise<number> {
    return (await this.stickies()).length;
  }

  async addsSticky(text: string): Promise<void> {
    const page = this.#page;
    const before = await this.#count();
    const spot = { x: FIRST_SPOT.x + SPOT_STEP * this.#made++, y: FIRST_SPOT.y };
    await page.getByRole("button", { name: "Sticky note", exact: true }).first().click();
    await page.mouse.move(spot.x, spot.y, { steps: 5 });
    await page.mouse.click(spot.x, spot.y);
    await eventually(
      async () => await this.#count() === before + 1,
      "the new sticky to be drawn",
      SHOWN_MS,
      50,
    );
    // A sticky just made is open for writing: the words go straight in.
    await this.types(text);
    await eventually(
      async () => (await this.stickies()).includes(text),
      `the new sticky to read "${text}"`,
      SHOWN_MS,
      50,
    );
  }

  /**
   * The id and the middle on the page of the sticky that reads `text`. Throws when none or
   * several do.
   */
  async #stickyReading(text: string): Promise<{ id: string; x: number; y: number }> {
    const found: unknown = JSON.parse(
      await this.#page.evaluate<string>(
        "JSON.stringify([...document.querySelectorAll('[data-block][data-kind=\"sticky\"]')]" +
          `.filter((each) => (each.textContent ?? '') === ${JSON.stringify(text)})` +
          ".map((each) => { const box = each.getBoundingClientRect(); " +
          "return [each.dataset.block, box.x + box.width / 2, box.y + box.height / 2]; }))",
      ),
    );
    const [only, more] = Array.isArray(found) ? found : [];
    const [id, x, y]: unknown[] = Array.isArray(only) ? only : [];
    if (
      more !== undefined || typeof id !== "string" || typeof x !== "number" ||
      typeof y !== "number"
    ) {
      throw new ScenarioError("scenario.invalid", `Not one sticky reads ${JSON.stringify(text)}`);
    }
    return { id, x, y };
  }

  /**
   * Waits until the sticky `id` holds the caret, before a key of the words is typed, so a way of
   * opening that does nothing fails its own step and says so, not a later one. Throws when `way`
   * did not open it.
   */
  async #isOpen(id: string, way: OpeningWay): Promise<void> {
    await eventually(
      () =>
        this.#page.evaluate<boolean>(
          "document.activeElement?.closest('.cm-content')?.closest('[data-block]')" +
            `?.getAttribute('data-block') === ${JSON.stringify(id)}`,
        ),
      `the sticky to be open for writing after ${way}`,
      SHOWN_MS,
      50,
    );
  }

  async opensSticky(text: string, way: OpeningWay): Promise<void> {
    const page = this.#page;
    // The words a person just wrote are drawn a moment after the writing is left.
    await eventually(
      async () => (await this.stickies()).includes(text),
      `the sticky "${text}" to be drawn`,
      SHOWN_MS,
      50,
    );
    const at = await this.#stickyReading(text);
    if (way === "a double press") {
      await page.mouse.click(at.x, at.y, { clickCount: 2, delay: 40 });
      await this.#isOpen(at.id, way);
      // A double press puts the caret where it landed, in the middle of the words. The person
      // goes to their end, where Enter and F2 start.
      await page.keyboard.press("Control+End");
      return;
    }
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press(way);
    await this.#isOpen(at.id, way);
  }

  async types(text: string): Promise<void> {
    await this.#page.keyboard.type(text, { delay: 10 });
    // The first Escape leaves the writing, the second the selection.
    await this.#page.keyboard.press("Escape");
    await this.#page.keyboard.press("Escape");
  }

  /**
   * A picture of the window once it is still: two pictures in a row are the same, so nothing is
   * read while it fades or slides in.
   */
  async stillPicture(): Promise<Picture> {
    let last = new Uint8Array();
    const still = await eventually(
      async () => {
        const taken = await this.#page.screenshot({});
        if (!(taken instanceof Uint8Array)) {
          throw new ScenarioError("scenario.invalid", "The browser gave no picture");
        }
        const same = taken.length === last.length && taken.every((byte, at) => byte === last[at]);
        last = new Uint8Array(taken);
        return same ? last : null;
      },
      "the window to be still",
      SHOWN_MS,
      STILL_MS,
    );
    return await readPicture(still);
  }

  async opensSettings(section: string): Promise<void> {
    await this.#settingsButton().click({ timeout: SHOWN_MS });
    await this.#page.getByRole("navigation", { name: "Settings", exact: true })
      .waitFor({ state: "visible", timeout: SHOWN_MS });
    await this.#page.getByRole("button", { name: section, exact: true })
      .click({ timeout: SHOWN_MS });
    await this.#page.getByRole("heading", { name: section, exact: true }).first()
      .waitFor({ state: "visible", timeout: SHOWN_MS });
  }

  /**
   * Always throws `scenario.invalid`: no `@window` scenario adds blocks of its own yet.
   */
  addsBlocks(): Promise<void> {
    return Promise.reject(notInWindow("Adding blocks"));
  }

  /**
   * Always throws `scenario.invalid`: no `@window` scenario exports yet.
   */
  exports(): Promise<Map<string, string>> {
    return Promise.reject(notInWindow("Exporting"));
  }

  /**
   * Always throws `scenario.invalid`: no `@window` scenario tests a model yet.
   */
  testsModel(): Promise<number> {
    return Promise.reject(notInWindow("Testing a model"));
  }

  async presses(name: string): Promise<void> {
    const button = this.#page.getByRole("button", { name, exact: true });
    await button.waitFor({ state: "visible", timeout: SHOWN_MS });
    this.#beforePress = await this.stillPicture();
    await button.click({ timeout: SHOWN_MS });
  }

  async seesDialog(): Promise<boolean> {
    return await this.#page.evaluate<boolean>(DIALOG_IN_FRONT);
  }

  async undimmedRows(): Promise<number[]> {
    if (this.#beforePress === null) {
      throw new ScenarioError("scenario.invalid", "Nothing was pressed that could dim the page");
    }
    const after = await this.stillPicture();
    const card = await this.#page.locator(PAGE_CARD).boundingBox();
    if (card === null) throw new ScenarioError("scenario.invalid", "The page shows no card");
    return undimmedRowsOf(this.#beforePress, after, card);
  }

  /**
   * Always throws `scenario.invalid`: no `@window` scenario undoes an agent yet.
   */
  undoesAgent(): Promise<void> {
    return Promise.reject(notInWindow("Undoing an agent's changes"));
  }

  get page(): MediaPage {
    return this.#page;
  }

  /**
   * Keeps the trace, a picture of the page and `words` in `folder`, for a run that failed.
   */
  async keeps(folder: string, words: string): Promise<void> {
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeTextFile(join(folder, "scenario.txt"), words);
    await this.#page.screenshot({ path: join(folder, "page.png") });
    await this.#context.tracing.stop({ path: join(folder, "trace.zip") });
  }

  /**
   * Closes the browser and stops serving the page.
   */
  async close(): Promise<void> {
    try {
      await this.#browser.close();
    } finally {
      await this.#app.close();
    }
  }
}
