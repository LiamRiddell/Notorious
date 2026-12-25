/**
 * @module
 * What a person of a `@window` scenario sees and does on the rows for what changed (#4328): the words
 * that are on screen whole, what a screen reader finds by role and name, and where the keyboard is
 * after real keys and presses. `changeRowsPage.tsx` draws the parts and answers nothing, so every
 * reading here is taken from the page itself.
 */
import { join } from "@std/path";
import { IOError } from "@notorious/validation/errors";
import type {
  ChangeRowProps,
  ChangeUndo,
  ChangeWriter,
} from "../../packages/ui/src/parts/changeRow.tsx";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { press } from "../../tools/launchMedia/shotKit.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * A change row as a scenario describes it: its data, with nothing that only the page can hold.
 */
export type DrawnRow = Omit<ChangeRowProps, "onClick" | "undo"> & {
  readonly undo?: Omit<ChangeUndo, "onClick">;
};

/**
 * A writer's line as a scenario describes it.
 */
export interface DrawnWriterLine {
  readonly writer: ChangeWriter;
  readonly count: string;
  /**
   * The words of its one action.
   */
  readonly undoAll: string;
  /**
   * Why that action is not available, when it is not.
   */
  readonly unavailable?: string;
}

/**
 * How wide a list of rows is: as in the narrowest side panel, or as in the board's side panel.
 */
export type ListWidth = "narrowest" | "panel";

/**
 * A return pill as a scenario describes it, and the button the keyboard is on before it.
 */
export interface DrawnPill {
  readonly text: string;
  readonly openLabel: string;
  readonly closeLabel: string;
  readonly before: string;
}

/**
 * Where the keyboard is.
 */
export interface FocusPlace {
  /**
   * The words of what has the focus, or an empty text when nothing has it.
   */
  readonly words: string;
  /**
   * The words a screen reader adds after its name.
   */
  readonly description: string;
  /**
   * Which row from the top it is in, from 1, or 0 when it is in none.
   */
  readonly row: number;
  /**
   * Where it is on screen, in pixels.
   */
  readonly left: number;
  readonly top: number;
}

/**
 * Where the parts are drawn.
 */
const GROUND = "[data-change-rows]";

/**
 * The app's one tooltip.
 */
const TOOLTIP = "[data-document-tooltip]";

/**
 * How long the page is given to come to rest after it is drawn or pressed, in milliseconds. Nothing
 * here moves longer than this.
 */
const REST_MS = 300;

/**
 * The most times Tab is pressed on the way to a control. A part here has fewer stops than this.
 */
const MOST_TABS = 6;

/**
 * The texts under `selector` that are on screen whole. A text that is cut, clipped to a pixel for
 * screen readers, transparent or past the window's edge is not one. Runs in the page.
 */
function textsSeen(selector: string): string[] {
  const root = document.querySelector(selector);
  if (root === null) return [];
  const isWhole = (text: Node): boolean => {
    const parent = text.parentElement;
    if (parent?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) !== true) {
      return false;
    }
    const range = document.createRange();
    range.selectNodeContents(text);
    const boxes = [new DOMRect(0, 0, innerWidth, innerHeight)];
    for (let at: Element | null = parent; at !== null; at = at.parentElement) {
      if (getComputedStyle(at).overflow !== "visible") boxes.push(at.getBoundingClientRect());
    }
    const lines = [...range.getClientRects()];
    // A line's box may stand a pixel or two out of a box that cuts none of its letters.
    return lines.length > 0 &&
      lines.every((line) =>
        boxes.every((box) =>
          line.left >= box.left - 2 && line.right <= box.right + 2 &&
          line.top >= box.top - 2 && line.bottom <= box.bottom + 2
        )
      );
  };
  const seen: string[] = [];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const words = texts.currentNode.textContent?.trim() ?? "";
    if (words !== "" && isWhole(texts.currentNode)) seen.push(words);
  }
  return seen;
}

/**
 * Where the keyboard is among the rows under `selector`. Runs in the page.
 */
function focusPlace(selector: string): FocusPlace {
  // The page's body is where the keyboard is when nothing has it.
  const held = document.activeElement === document.body ? null : document.activeElement;
  const topOf = (element: Element) => element.getBoundingClientRect().top;
  const rows = [...document.querySelectorAll(`${selector} [role="listitem"]`)]
    .sort((one, other) => topOf(one) - topOf(other));
  const { left, top } = held?.getBoundingClientRect() ?? new DOMRect();
  return {
    words: (held?.getAttribute("aria-label") ?? held?.textContent ?? "").trim(),
    description: (held?.getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim(),
    row: rows.findIndex((row) => row.contains(held)) + 1,
    left,
    top,
  };
}

/**
 * What is wrong with how the row under `selector` cuts its long `name`, or an empty text when it ends
 * in an ellipsis and nothing of the row stands out of it. Runs in the page.
 */
function cutFault({ selector, name }: { selector: string; name: string }): string {
  const row = document.querySelector(`${selector} [role="listitem"]`);
  if (row === null) return "there is no row";
  const parts = [...row.querySelectorAll<HTMLElement>("*")];
  const holder = parts.findLast((part) => part.textContent === name);
  if (holder === undefined) return "the row does not hold the name";
  const { overflow, textOverflow, webkitLineClamp } = getComputedStyle(holder);
  const isCut = holder.scrollHeight > holder.clientHeight + 1 ||
    holder.scrollWidth > holder.clientWidth + 1;
  const endsInEllipsis = webkitLineClamp !== "none" || textOverflow === "ellipsis";
  if (!isCut || overflow === "visible" || !endsInEllipsis) return "the name has no ellipsis";
  const room = row.getBoundingClientRect();
  const out = [holder, ...row.querySelectorAll("button")].find((part) => {
    const box = part.getBoundingClientRect();
    return box.left < room.left - 1 || box.right > room.right + 1 || box.bottom > room.bottom + 1;
  });
  return out === undefined ? "" : `"${out.textContent?.slice(0, 40)}" stands out of the row`;
}

/**
 * What keeps `words` from standing on one line in the first row under `selector`, or an empty text
 * when they do. Runs in the page.
 */
function lineFault({ selector, words }: { selector: string; words: readonly string[] }): string {
  const row = document.querySelector(`${selector} [role="listitem"]`);
  if (row === null) return "there is no row";
  const parts = [...row.querySelectorAll("*")];
  const middles: number[] = [];
  for (const word of words) {
    const box = parts.findLast((part) => part.textContent === word)?.getBoundingClientRect();
    if (box === undefined) return `the row does not hold "${word}"`;
    middles.push((box.top + box.bottom) / 2);
  }
  const apart = Math.max(...middles) - Math.min(...middles);
  return apart <= 2 ? "" : `"${words.join('", "')}" are ${apart}px apart from top to bottom`;
}

/**
 * What is wrong with where the mark of the reason under `selector` stands, or an empty text when it
 * is level with the first of the reason's lines. A reason on one line is a fault, since it would
 * show nothing. Runs in the page.
 */
function markFault(selector: string): string {
  const icon = document.querySelector(`${selector} .nui-list-row__status-icon`);
  const text = document.querySelector(`${selector} .nui-list-row__status-text`);
  if (icon === null || text === null) return "there is no reason with a mark";
  const range = document.createRange();
  range.selectNodeContents(text);
  const middles = [...range.getClientRects()].map(({ top, bottom }) => (top + bottom) / 2);
  const first = Math.min(...middles);
  if (Math.max(...middles) - first <= 2) return "the reason is on one line";
  const box = icon.getBoundingClientRect();
  const apart = (box.top + box.bottom) / 2 - first;
  return Math.abs(apart) <= 2 ? "" : `the mark is ${apart}px under the first line`;
}

/**
 * The script of `changeRowsPage.tsx` for the browser, built from the code as it is now. Throws
 * `IOError` when it does not build.
 */
async function changeRowsScript(): Promise<string> {
  const here = import.meta.dirname ?? ".";
  const { success, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "bundle",
      "--platform=browser",
      "--format=iife",
      join(here, "changeRowsPage.tsx"),
    ],
    cwd: join(here, "..", ".."),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const said = new TextDecoder();
  if (success) return said.decode(stdout);
  const why = said.decode(stderr).trim().slice(-400);
  throw new IOError({ message: `The change rows did not build: ${why}` });
}

/**
 * The rows for what changed on the app's real page, read and used as a person does.
 */
export class PageChangeRows {
  readonly #scenario: HandsPlace;
  #before: FocusPlace | null = null;

  /**
   * The rows of the scenario at `place`.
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
   * What `read`, one of the functions above that run in the page, answers for `argument`.
   */
  #reads<Argument, Answer>(read: (argument: Argument) => Answer, argument: Argument) {
    return this.#page.evaluate<Answer>(`(${String(read)})(${JSON.stringify(argument)})`);
  }

  /**
   * Has the page draw `data` with its drawing called `drawing`, and waits until it is at rest.
   */
  async #draws(drawing: "rows" | "writerLine" | "returnPill", data: unknown): Promise<void> {
    await this.#page.evaluate(await changeRowsScript());
    await this.#page.evaluate(`notoriousChangeRows.${drawing}(${JSON.stringify(data)})`);
    await this.#page.waitForTimeout(REST_MS);
  }

  /**
   * Puts a list of `rows` on screen, `width` wide.
   */
  async drawsRows(rows: readonly DrawnRow[], width: ListWidth = "narrowest"): Promise<void> {
    await this.#draws("rows", { rows, width });
  }

  /**
   * Puts a writer's line on screen.
   */
  async drawsWriterLine(line: DrawnWriterLine): Promise<void> {
    await this.#draws("writerLine", line);
  }

  /**
   * Puts a return pill on screen, with the keyboard on the button before it.
   */
  async drawsReturnPill(pill: DrawnPill): Promise<void> {
    await this.#draws("returnPill", pill);
    await this.tabsTo(pill.before);
  }

  /**
   * The texts of the parts that are on screen whole.
   */
  seen(): Promise<string[]> {
    return this.#reads(textsSeen, GROUND);
  }

  /**
   * The texts of the app's tooltip that are on screen whole.
   */
  tooltip(): Promise<string[]> {
    return this.#reads(textsSeen, TOOLTIP);
  }

  /**
   * How many parts of `role` a screen reader finds, all of them or those whose whole name is `name`.
   */
  async spoken(role: "button" | "listitem", name?: string): Promise<number> {
    const named = name === undefined ? "" : `[name=${JSON.stringify(name)} s]`;
    return await this.#page.locator(`${GROUND} >> role=${role}${named}`).count();
  }

  /**
   * Presses Tab until the control that says `words` has the focus. Throws when Tab does not reach it.
   */
  async tabsTo(words: string): Promise<void> {
    for (let tabs = 0; tabs < MOST_TABS; tabs++) {
      await this.#page.keyboard.press("Tab");
      if ((await this.focus()).words === words) return;
    }
    throw new ScenarioError("scenario.invalid", `Tab does not reach "${words}"`);
  }

  /**
   * Presses `key` once.
   */
  async presses(key: "Tab" | "ArrowDown"): Promise<void> {
    await this.#page.keyboard.press(key);
    await this.#page.waitForTimeout(REST_MS);
  }

  /**
   * Presses the button called `name` with the pointer, and keeps where the keyboard was before.
   */
  async pressesButton(name: string): Promise<void> {
    this.#before = await this.focus();
    await press(
      this.#page,
      this.#page.locator(`${GROUND} >> role=button[name=${JSON.stringify(name)} s]`),
    );
    await this.#page.waitForTimeout(REST_MS);
  }

  /**
   * Where the keyboard is now.
   */
  focus(): Promise<FocusPlace> {
    return this.#reads(focusPlace, GROUND);
  }

  /**
   * Where the keyboard was before the last press of a button. Throws when there was none.
   */
  focusBefore(): FocusPlace {
    if (this.#before !== null) return this.#before;
    throw new ScenarioError("scenario.invalid", "No button was pressed");
  }

  /**
   * What is wrong with how the row cuts its long `name`, or an empty text.
   */
  cutFault(name: string): Promise<string> {
    return this.#reads(cutFault, { selector: GROUND, name });
  }

  /**
   * What keeps `words` from standing on one line in the first row, or an empty text.
   */
  lineFault(words: readonly string[]): Promise<string> {
    return this.#reads(lineFault, { selector: GROUND, words });
  }

  /**
   * What is wrong with where the mark of a reason of more than one line stands, or an empty text.
   */
  markFault(): Promise<string> {
    return this.#reads(markFault, GROUND);
  }
}
