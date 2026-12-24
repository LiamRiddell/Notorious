/**
 * @module
 * The development page of one scenario (#4172): `deno task page:dev` as `deno.json` spells it, with
 * a browser tab on what it serves. A scenario that saves a part runs the task in a copy of the
 * repository, so the checkout is never changed. Everything started is stopped by `close`.
 */
import { join } from "@std/path";
import { launchMediaBrowser } from "../../tools/launchMedia/playwrightLoader.ts";
import {
  copyOfTheRepository,
  type DevPage,
  type DevTab,
  goHome,
  makeBoard,
  openBoard,
  openDevPage,
  removeCopy,
  ROOT,
  startDevPage,
} from "../../tools/tests/realDevPage.ts";
import { ScenarioError } from "./gherkin.ts";

/**
 * What `value` holds, or the error of a scenario that asks for `what` before a step made it.
 */
function made<T>(value: T | null, what: string): T {
  if (value === null) {
    throw new ScenarioError("scenario.invalid", `The scenario has no ${what} yet`);
  }
  return value;
}

/**
 * The development page a scenario runs, opens and saves parts of.
 */
export class DevPageRun {
  readonly #started = new AsyncDisposableStack();
  #emptyPath: string | null = null;
  #served: DevPage | null = null;
  #copy: string | null = null;
  #tab: DevTab | null = null;
  #saved: string | null = null;
  #answers: readonly string[] | null = null;

  /**
   * The page server that runs.
   */
  get served(): DevPage {
    return made(this.#served, "development page");
  }

  /**
   * The copy of the repository the page is built from.
   */
  get copy(): string {
    return made(this.#copy, "copy of the repository");
  }

  /**
   * The browser tab the page is open in.
   */
  get tab(): DevTab {
    return made(this.#tab, "open development page");
  }

  /**
   * The words the saved change puts on the page.
   */
  get saved(): string {
    return made(this.#saved, "saved change");
  }

  /**
   * The questions to the board that came back answered.
   */
  get answers(): readonly string[] {
    return made(this.#answers, "question to the board");
  }

  /**
   * Asks the open board with `ask`, which answers the questions that came back answered.
   */
  async asks(ask: (tab: DevTab) => Promise<readonly string[]>): Promise<void> {
    this.#answers = await ask(this.tab);
  }

  /**
   * Saves a change with `save`, which edits the copy and answers the words it put there.
   */
  async saves(save: (copy: string) => Promise<string>): Promise<void> {
    this.#saved = await save(this.copy);
  }

  /**
   * Takes every program off the PATH the task will run with, so no `claude` can be found.
   */
  async hasNoPrograms(): Promise<void> {
    if (this.#emptyPath !== null) return;
    const empty = await Deno.makeTempDir({ prefix: "notorious-no-programs-" });
    this.#started.defer(() => Deno.remove(empty, { recursive: true }));
    this.#emptyPath = empty;
  }

  /**
   * Runs the task from the checkout until it serves the page.
   */
  async runs(): Promise<void> {
    await this.#serves(ROOT);
  }

  /**
   * Runs the task from a copy of the repository and opens the page in a browser, on Home or on a
   * board with one note.
   */
  async opens(on: "home" | "board"): Promise<void> {
    const copy = await copyOfTheRepository();
    this.#started.defer(() => removeCopy(copy));
    this.#copy = copy;
    await this.#serves(copy);
    const browser = await launchMediaBrowser();
    this.#started.defer(() => browser.close());
    const vault = await Deno.makeTempDir({ prefix: "notorious-dev-page-" });
    this.#started.defer(() => Deno.remove(vault, { recursive: true }));
    await makeBoard(browser, this.served.address, vault);
    const tab = await openDevPage(browser, this.served.address);
    this.#tab = tab;
    await tab.context.tracing.start({ screenshots: true, snapshots: true });
    await (on === "board" ? openBoard(tab) : goHome(tab));
  }

  /**
   * Starts the task in `root`, and stops it when the run closes.
   */
  async #serves(root: string): Promise<void> {
    const env = this.#emptyPath === null ? {} : { PATH: this.#emptyPath };
    const served = await startDevPage(root, env);
    this.#started.defer(() => served.stop());
    this.#served = served;
  }

  /**
   * Keeps the trace, a picture of the page and `words` in `folder`, for a run that failed, and
   * answers whether it did. A run with no open page keeps nothing.
   */
  async keeps(folder: string, words: string): Promise<boolean> {
    if (this.#tab === null) return false;
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeTextFile(join(folder, "scenario.txt"), words);
    await this.#tab.page.screenshot({ path: join(folder, "page.png") });
    await this.#tab.context.tracing.stop({ path: join(folder, "trace.zip") });
    return true;
  }

  /**
   * Stops everything the run started, the last first, each also when another did not stop.
   */
  async close(): Promise<void> {
    await this.#started.disposeAsync();
  }
}
