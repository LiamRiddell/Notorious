/**
 * @module
 * What the scenarios about the first setup do to the app and see of it (#4212): a newer version
 * that is ready, the app opened with no vault, what lies over a button, and the words on the screen.
 */
import { ScenarioError } from "../runner/gherkin.ts";
import type { CoreChange, HandsPlace } from "../runner/hands.ts";

/**
 * Where the app hears of a newer version. It has none until a step readies one, and nothing of it
 * reaches the network.
 */
export class ScenarioUpdates implements NonNullable<CoreChange["updates"]> {
  #ready: string | null = null;

  /**
   * Has `version` ready to download, as the app's own check finds it.
   */
  readies(version: string): void {
    this.#ready = version;
  }

  /**
   * What the check found.
   */
  status(): { state: "none" } | { state: "ready"; version: string; page: string } {
    return this.#ready === null
      ? { state: "none" }
      : { state: "ready", version: this.#ready, page: "https://example.com/release" };
  }

  /**
   * Always throws `scenario.invalid`: no scenario installs a version.
   */
  install(): Promise<never> {
    return Promise.reject(new ScenarioError("scenario.invalid", "A scenario installs no version"));
  }

  /**
   * Looks again, which finds the same.
   */
  retry(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * How far inside a button's edges it is looked at, in CSS pixels, so its round corners are not.
 */
const INSIDE_EDGE = 6;

/**
 * What lies over the middle or near a corner of the button called `name`, read from the page as a
 * JSON list of class names. The list is null when the page draws no such button.
 */
export function coversOf(name: string): string {
  return "JSON.stringify((() => { const button = [...document.querySelectorAll('button')]" +
    `.find((each) => (each.textContent ?? '').trim() === ${JSON.stringify(name)}); ` +
    "if (button === undefined) return null; const box = button.getBoundingClientRect(); " +
    `const left = box.left + ${INSIDE_EDGE}, right = box.right - ${INSIDE_EDGE}, ` +
    `top = box.top + ${INSIDE_EDGE}, bottom = box.bottom - ${INSIDE_EDGE}; ` +
    "return [[(left + right) / 2, (top + bottom) / 2], [left, top], [right, top], " +
    "[left, bottom], [right, bottom]].map(([x, y]) => document.elementFromPoint(x, y))" +
    ".filter((found) => !button.contains(found))" +
    ".map((found) => found?.getAttribute('class') ?? 'the edge of the window'); })())";
}

/**
 * The class names in `answer`, what the page said to {@link coversOf} for the button `name`.
 * Throws `scenario.invalid` when the page draws no such button.
 */
export function coversFrom(answer: string, name: string): string[] {
  const covers: unknown = JSON.parse(answer);
  if (!Array.isArray(covers)) {
    throw new ScenarioError("scenario.invalid", `The page draws no button "${name}"`);
  }
  return covers.map(String);
}

/**
 * Whether the page draws something that reads `words`, wherever on the page it is.
 */
export function drawsWords(words: string): string {
  return "[...document.querySelectorAll('body *')].some((each) => " +
    "each.childElementCount === 0 && " +
    `(each.textContent ?? '').includes(${JSON.stringify(words)}) && ` +
    "each.checkVisibility({ opacityProperty: true, visibilityProperty: true }))";
}

/**
 * A computer the app was never opened on, and what the person sees there.
 */
export class FirstSetup {
  readonly #place: HandsPlace;
  readonly #updates = new ScenarioUpdates();

  /**
   * Makes the hands of the scenario at `place`, with no newer version until `readyUpdate`.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * Has the newer `version` of the app ready to download.
   */
  async readyUpdate(version: string): Promise<void> {
    this.#updates.readies(version);
    await this.#place.coreStartsWith({ updates: this.#updates });
  }

  /**
   * Opens the app. The scenario has made no vault, so the first setup shows.
   */
  async opensApp(): Promise<void> {
    await this.#place.opensWindow();
  }

  /**
   * What lies over the button called `name`, by class name. Empty when all of it can be pressed.
   */
  async coversOver(name: string): Promise<string[]> {
    return coversFrom(await this.#place.window().page.evaluate<string>(coversOf(name)), name);
  }

  /**
   * Whether anything on the screen reads `words`.
   */
  async seesWords(words: string): Promise<boolean> {
    return await this.#place.window().page.evaluate<boolean>(drawsWords(words));
  }
}
