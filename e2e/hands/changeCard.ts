/**
 * @module
 * What a person of a `@window` scenario does with a change card and sees on it (#4329, #4440). The parts
 * are drawn by `changeCardPage.tsx`. Everything read here is read from the screen: the words with
 * nothing over them, the names a screen reader is given, the sizes, and the pictures of an outline
 * and of a focus ring.
 */
import { join } from "@std/path";
import { sameBytes } from "@notorious/common";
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
 * What the picture of a text shows of its focus ring.
 */
export interface RingSeen {
  /**
   * The longest line of the ring near the top, right, bottom and left edge, as a share of that
   * edge: near one for a whole side and near none for a side that is not drawn.
   */
  readonly sides: readonly number[];
  /**
   * How many pixels of letters the ring is drawn over.
   */
  readonly crossed: number;
}

/**
 * The title of the sticky the card is about, which the card shows.
 */
const TITLE = "Travel plan";

/**
 * The name a screen reader is given for the card.
 */
const CARD_NAME = `Change to ${TITLE}`;

/**
 * How much around a text its picture takes in, in pixels: more than a ring outside it needs.
 */
const AROUND_PX = 8;

/**
 * How far one turn of the wheel goes, in pixels: past the end of any text a scenario shows.
 */
const WHEEL_PX = 20_000;

/**
 * How different from the ground a pixel of an outline, a ring or a letter is, summed over red,
 * green and blue.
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
 * The color most of `picture` has: the ground its letters stand on.
 */
function groundOf(picture: Picture): readonly number[] {
  const counts = new Map<string, number>();
  let most = "";
  for (let at = 0; at < picture.pixels.length; at += 4) {
    const color = picture.pixels.subarray(at, at + 4).join();
    counts.set(color, (counts.get(color) ?? 0) + 1);
    if ((counts.get(color) ?? 0) > (counts.get(most) ?? 0)) most = color;
  }
  return most.split(",").map(Number);
}

/**
 * The focus ring in `focused`, a picture of a text with the keyboard on it, told from `rest`, the
 * same picture without: what changed is the ring, and what was no ground at rest is a letter.
 * Throws `scenario.invalid` for pictures of different sizes.
 */
export function ringIn(rest: Picture, focused: Picture): RingSeen {
  const { width, height } = rest;
  if (width !== focused.width || height !== focused.height) {
    throw new ScenarioError("scenario.invalid", "The two pictures are not of one place");
  }
  const ground = groundOf(rest);
  const apart = (one: readonly number[], other: readonly number[]) =>
    [0, 1, 2].reduce((sum, at) => sum + Math.abs((one[at] ?? 0) - (other[at] ?? 0)), 0) > INK;
  // The changed pixels of each row and of each column: a side of the ring fills most of one.
  const across = Array.from({ length: height }, () => 0);
  const down = Array.from({ length: width }, () => 0);
  let crossed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const before = pixelAt(rest, x, y) ?? [];
      if (!apart(before, pixelAt(focused, x, y) ?? [])) continue;
      across[y] = (across[y] ?? 0) + 1;
      down[x] = (down[x] ?? 0) + 1;
      if (apart(before, ground)) crossed += 1;
    }
  }
  // Each side is the fullest row or column of its own half: top, right, bottom, left.
  const [row, column] = [Math.floor(height / 2), Math.floor(width / 2)];
  const sides = [
    Math.max(...across.slice(0, row)) / width,
    Math.max(...down.slice(column)) / height,
    Math.max(...across.slice(row)) / width,
    Math.max(...down.slice(0, column)) / height,
  ];
  return { sides, crossed };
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
    const [x, y] = await this.#middleOf(words);
    await this.#page.mouse.move(x, y);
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
    return dashesAlong(await readPicture(await this.#pictures(clip)));
  }

  /**
   * Moves the keyboard to the first text of the card, as a person does: a press on the card's title,
   * then Tab.
   */
  async tabsToText(): Promise<void> {
    await this.#pressesTitle();
    await this.#page.keyboard.press("Tab");
  }

  /**
   * Presses `key` once, where the keyboard is.
   */
  async presses(key: "PageDown" | "End"): Promise<void> {
    await this.#page.keyboard.press(key);
  }

  /**
   * The name of the part the keyboard is on, as its label says it. Empty for a part with none.
   */
  focusedName(): Promise<string> {
    return this.#page.evaluate<string>(
      `document.getElementById(document.activeElement.getAttribute("aria-labelledby"))` +
        `?.textContent ?? ""`,
    );
  }

  /**
   * The focus ring of the long text called `name`, read from pictures with the keyboard on it and
   * off it. The keyboard is on it again after. Null while the text still scrolls, when two pictures
   * cannot be compared.
   */
  async ringOf(name: string): Promise<RingSeen | null> {
    const box = await this.#page.getByRole("group", { name, exact: true }).boundingBox();
    if (box === null) throw new ScenarioError("scenario.invalid", `No long text "${name}"`);
    const clip = {
      x: Math.floor(box.x) - AROUND_PX,
      y: Math.floor(box.y) - AROUND_PX,
      width: Math.ceil(box.width) + 2 * AROUND_PX,
      height: Math.ceil(box.height) + 2 * AROUND_PX,
    };
    await this.#pressesTitle();
    const rest = await this.#pictures(clip);
    await this.tabsToText();
    const focused = await this.#pictures(clip);
    await this.#pressesTitle();
    const after = await this.#pictures(clip);
    await this.tabsToText();
    if (!sameBytes(rest, after)) return null;
    return ringIn(await readPicture(rest), await readPicture(focused));
  }

  /**
   * Presses the card's title, which takes the keyboard off whatever it was on.
   */
  async #pressesTitle(): Promise<void> {
    const [x, y] = await this.#middleOf(TITLE);
    await this.#page.mouse.click(x, y);
  }

  /**
   * The point on the line that says `words`, in the middle of the card.
   */
  async #middleOf(words: string): Promise<readonly [x: number, y: number]> {
    const line = (await this.linesSeen()).find((each) => each.words === words);
    if (line === undefined) {
      throw new ScenarioError("scenario.invalid", `"${words}" is not on screen`);
    }
    const card = await this.cardBox();
    return [card.x + card.width / 2, (line.top + line.bottom) / 2];
  }

  /**
   * A picture of the part of the page at `clip`, with every transition at its end.
   */
  async #pictures(clip: Box): Promise<Uint8Array> {
    const picture = await this.#page.screenshot({ clip, animations: "disabled" });
    if (picture instanceof Uint8Array) return picture;
    throw new ScenarioError("scenario.invalid", "The page gave no picture");
  }
}
