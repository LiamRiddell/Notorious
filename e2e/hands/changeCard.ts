/**
 * @module
 * What a person of a `@window` scenario does with a change card and sees on it (#4329). The parts
 * are drawn by `changeCardPage.tsx`. Everything read here is read from the screen: the words with
 * nothing over them, the names a screen reader is given, the sizes, and the picture of an outline.
 */
import { join } from "@std/path";
import { IOError } from "@notorious/validation/errors";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { type Picture, pixelAt, readPicture } from "../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";
import type { CardWords } from "./changeCardPage.tsx";

/**
 * A line of words on screen, and where it is.
 */
export interface SeenLine {
  readonly words: string;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Where a part is on screen, and how large.
 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The name a screen reader is given for the card.
 */
const CARD_NAME = "Change to Travel plan";

/**
 * How far one turn of the wheel goes, in pixels: past the end of any text a scenario shows.
 */
const WHEEL_PX = 20_000;

/**
 * How different from the middle of the place a pixel of the outline is, summed over red, green and
 * blue.
 */
const INK = 60;

/**
 * Reads each line of words a person can see, from top to bottom: it has a size, it is not
 * transparent, and nothing is over its middle. A line scrolled out of its box is not seen.
 */
const LINES_SEEN = `(() => {
  const seen = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const holder = node.parentElement;
    if (!holder.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let start = 0;
    for (const words of node.data.split("\\n")) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + words.length);
      start += words.length + 1;
      const box = range.getBoundingClientRect();
      if (words.trim() === "" || box.width < 2 || box.height < 2) continue;
      const over = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (over !== null && holder.contains(over)) {
        seen.push({ words: words.trim(), top: box.top, bottom: box.bottom });
      }
    }
  }
  return seen.sort((one, other) => one.top - other.top);
})()`;

/**
 * The script of `changeCardPage.tsx` for the browser, built from the code as it is now. Throws
 * `IOError` when it does not build.
 */
async function pageScript(): Promise<string> {
  const here = import.meta.dirname ?? ".";
  const { success, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["bundle", "--platform=browser", "--format=iife", join(here, "changeCardPage.tsx")],
    cwd: join(here, "..", ".."),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const said = new TextDecoder();
  if (success) return said.decode(stdout);
  const why = said.decode(stderr).trim().slice(-400);
  throw new IOError({ message: `The change card's page did not build: ${why}` });
}

/**
 * How many separate dashes are drawn along each edge of `picture`: top, right, bottom, left. A
 * solid edge has one and an edge with no line has none.
 */
export function dashesAlong(picture: Picture): readonly number[] {
  const { width, height } = picture;
  const colorAt = (x: number, y: number) => pixelAt(picture, x, y) ?? [];
  const middle = colorAt(Math.floor(width / 2), Math.floor(height / 2));
  const inked = (x: number, y: number) => {
    const color = colorAt(x, y);
    return middle.reduce((sum, part, at) => sum + Math.abs(part - (color[at] ?? 0)), 0) > INK;
  };
  const dashes = (length: number, at: (step: number) => boolean) =>
    Array.from({ length }, (_, step) => at(step) && (step === 0 || !at(step - 1)))
      .filter(Boolean).length;
  return [
    dashes(width, (step) => inked(step, 0)),
    dashes(height, (step) => inked(width - 1, step)),
    dashes(width, (step) => inked(step, height - 1)),
    dashes(height, (step) => inked(0, step)),
  ];
}

/**
 * The change card and the mark, over the app's real page.
 */
export class ChangeCardHands {
  readonly #scenario: HandsPlace;
  #drawn = false;

  /**
   * The parts in the window of the scenario at `place`.
   */
  constructor(place: HandsPlace) {
    this.#scenario = place;
  }

  /**
   * The page of the window open now. Throws `scenario.step.needs-window` in a run with none.
   */
  get #page(): MediaPage {
    return this.#scenario.window().page;
  }

  /**
   * Asks the page script to draw, and brings it into the page the first time.
   */
  async #draws(verb: "show" | "hand" | "mark", data: CardWords | string): Promise<void> {
    if (!this.#drawn) await this.#page.evaluate(await pageScript());
    this.#drawn = true;
    await this.#page.evaluate(`notoriousChangeCard.${verb}(${JSON.stringify(data)})`);
  }

  /**
   * Puts a new card with `words` on screen.
   */
  async showsCard(words: CardWords): Promise<void> {
    await this.#draws("show", words);
  }

  /**
   * Hands the card on screen other words, as when its old text arrives.
   */
  async handsCard(words: CardWords): Promise<void> {
    await this.#draws("hand", words);
  }

  /**
   * Puts the mark called `label` on screen, over the place a sticky had.
   */
  async showsMark(label: string): Promise<void> {
    await this.#draws("mark", label);
  }

  /**
   * Every line of words a person can see, from top to bottom.
   */
  linesSeen(): Promise<readonly SeenLine[]> {
    return this.#page.evaluate<readonly SeenLine[]>(LINES_SEEN);
  }

  /**
   * Where the card is, found by the name a screen reader is given.
   */
  async cardBox(): Promise<Box> {
    const box = await this.#page.getByRole("group", { name: CARD_NAME, exact: true }).boundingBox();
    if (box === null) throw new ScenarioError("scenario.invalid", "No card is on screen");
    return box;
  }

  /**
   * Rests the pointer on the line that says `words`, in the middle of the card.
   */
  async restsOn(words: string): Promise<void> {
    const line = (await this.linesSeen()).find((each) => each.words === words);
    if (line === undefined) {
      throw new ScenarioError("scenario.invalid", `"${words}" is not on screen`);
    }
    const card = await this.cardBox();
    await this.#page.mouse.move(card.x + card.width / 2, (line.top + line.bottom) / 2);
  }

  /**
   * Turns the wheel down, where the pointer rests.
   */
  async turnsWheel(): Promise<void> {
    await this.#page.mouse.wheel(0, WHEEL_PX);
  }

  /**
   * How many dashes the outline called `name` shows along each edge, counted in a picture of it.
   * Null when a screen reader finds nothing of that name.
   */
  async dashesOf(name: string): Promise<readonly number[] | null> {
    const mark = this.#page.getByRole("img", { name, exact: true });
    if (await mark.count() !== 1) return null;
    const clip = await mark.boundingBox();
    if (clip === null) return null;
    const picture = await this.#page.screenshot({ clip });
    if (!(picture instanceof Uint8Array)) {
      throw new ScenarioError("scenario.invalid", "The page gave no picture");
    }
    return dashesAlong(await readPicture(picture));
  }
}
