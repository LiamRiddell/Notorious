/**
 * @module
 * What a person does and sees around an open dialog in the window (#4176, ADR-0690): the menus
 * that lead to one, the box its scrim dims, what is behind it, and the title bar above it.
 */
import { eventually } from "#test-kit";
import type { MediaLocator, MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";
import { SHELL_ASKED, SHELL_STAND_IN } from "./shell.ts";

/**
 * How long the page is given to show something, in milliseconds.
 */
const SHOWN_MS = 30_000;

/**
 * How often a change on the page is looked for, in milliseconds.
 */
const LOOK_MS = 50;

/**
 * The card the page beside the sidebar is drawn on.
 */
const PAGE_CARD = ".nui-workspace > .nui-lifted";

/**
 * The two places that can each have a button of the same name: the page's card, and the sidebar.
 */
const PLACES = { card: PAGE_CARD, sidebar: ".nui-nav-panel" };

/**
 * One of the places a button is looked for in.
 */
export type ButtonPlace = keyof typeof PLACES;

/**
 * The edges of a box on the page, in pixels from the window's top left corner.
 */
export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * An open dialog: its title, all its words, the box its scrim dims, and the two boxes that can be
 * compared with: the whole window, and the window below the title bar as it is drawn now.
 */
export interface OpenDialog {
  readonly title: string;
  readonly words: string;
  readonly scrim: Edges;
  readonly window: Edges;
  readonly belowTitleBar: Edges;
}

/**
 * The open dialog as JSON, or `null`: the fields of `OpenDialog`. The title bar's end is read from
 * the bar as it is drawn, so no height is written down here. One on its way out still counts.
 */
const OPEN_DIALOG = "(() => { " +
  "const scrim = document.querySelector('.nui-overlay:has(> .nui-dialog, > .nui-sheet)'); " +
  "if (scrim === null) return 'null'; " +
  "const { left, top, right, bottom } = scrim.getBoundingClientRect(); " +
  "const bar = document.querySelector('[data-titlebar]')?.getBoundingClientRect().bottom ?? 0; " +
  "const page = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }; " +
  "return JSON.stringify({ title: scrim.querySelector('h1, h2')?.textContent ?? '', " +
  "words: scrim.textContent, scrim: { left, top, right, bottom }, window: page, " +
  "belowTitleBar: { ...page, top: bar } }); })()";

/**
 * What is behind a dialog, in words: the headings, the sidebar's chosen rows and the open menus.
 */
const BEHIND = "JSON.stringify([...document.querySelectorAll(" +
  "'h1, h2, [aria-current], [role=menu]')]" +
  ".filter((each) => each.closest('.nui-overlay') === null && each.checkVisibility())" +
  ".map((each) => (each.getAttribute('role') ?? each.tagName) + ' ' + each.textContent))";

/**
 * The first spot, from the board's top left, that is 40 px or more from every block, since a press
 * just outside a block still counts as one on it, and under none of the bars that float above.
 * Blocks are told by their boxes: the board takes the pointer for them. Null where there is none.
 */
const EMPTY_SPOT = "(() => { " +
  "const board = document.querySelector('.nui-canvas'); " +
  "if (board === null) return null; " +
  "const { left, top, right, bottom } = board.getBoundingClientRect(); " +
  "const blocks = [...board.querySelectorAll('[data-block]')]" +
  ".map((each) => each.getBoundingClientRect()); " +
  "const clear = (x, y) => blocks.every((box) => x < box.left - 40 || x > box.right + 40 || " +
  "y < box.top - 40 || y > box.bottom + 40); " +
  "const bare = (x, y) => { const met = document.elementFromPoint(x, y); " +
  "return met !== null && board.contains(met) && " +
  "met.closest('button, [role=toolbar], [role=group]') === null; }; " +
  "for (let y = top + 100; y < bottom; y += 40) for (let x = left + 100; x < right; x += 40) { " +
  "if (clear(x, y) && bare(x, y)) return { x, y }; " +
  "} return null; })()";

/**
 * The person's hands and eyes around a dialog, in the scenario's window.
 */
export class DialogHands {
  readonly #place: HandsPlace;

  /**
   * Hands in the scenario at `place`.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * The page of the window that is open now.
   */
  get #page(): MediaPage {
    return this.#place.window().page;
  }

  /**
   * Has every window from here on draw the app's own title bar, as the desktop shell does. Said
   * before the vault or the board is made, so the window opens once.
   */
  async hasTitleBar(): Promise<void> {
    await this.#place.windowOpensWith(SHELL_STAND_IN);
  }

  /**
   * Presses the button called `button`, then picks each item of `path` in the menu it opens. An
   * item is named by how its words start, since a shortcut can follow them. It is done once the
   * menu is gone. With `place` the button is the one there, where the card and the sidebar each
   * have one of that name.
   */
  async picks(button: string, path: readonly string[], place?: ButtonPlace): Promise<void> {
    const page = this.#page;
    const named = place === undefined
      ? page.getByRole("button", { name: button, exact: true })
      : page.locator(`${PLACES[place]} button[aria-label=${JSON.stringify(button)}]`);
    await named.first().click({ timeout: SHOWN_MS });
    await this.#picksRows(path);
  }

  /**
   * Right-clicks the block that says `text`, then picks each item of `path` in its menu.
   */
  async picksOnBlock(text: string, path: readonly string[]): Promise<void> {
    const block = this.#page.locator(`[data-block]:has-text(${JSON.stringify(text)})`).first();
    await block.waitFor({ state: "visible", timeout: SHOWN_MS });
    await this.#clicksMiddle(block, text, "right");
    await this.#picksRows(path);
  }

  /**
   * Right-clicks the board where no block is, then picks each item of `path` in its menu.
   */
  async picksOnBoard(path: readonly string[]): Promise<void> {
    const spot = await this.#page.evaluate<{ x: number; y: number } | null>(EMPTY_SPOT);
    if (spot === null) throw new ScenarioError("scenario.invalid", "The board has no empty spot");
    await this.#page.mouse.click(spot.x, spot.y, { button: "right" });
    await this.#picksRows(path);
  }

  /**
   * Picks each item of `path` in the open menu, and waits until the menu is gone.
   */
  async #picksRows(path: readonly string[]): Promise<void> {
    const page = this.#page;
    for (const words of path) {
      const start = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await page.getByRole("menuitem", { name: new RegExp(`^${start}`) }).first()
        .click({ timeout: SHOWN_MS });
    }
    if (path.length === 0) return;
    await eventually(
      async () => await page.getByRole("menuitem").count() === 0,
      "the menu to be gone",
      SHOWN_MS,
      LOOK_MS,
    );
  }

  /**
   * Types `folder` into the open dialog that opens a vault by its folder, presses Open vault, and
   * waits until another dialog has taken its place.
   */
  async givesFolder(folder: string): Promise<void> {
    const field = this.#page.locator(".nui-dialog #vault-folder");
    await field.click({ timeout: SHOWN_MS });
    await this.#page.keyboard.type(folder);
    await this.#page.getByRole("button", { name: "Open vault", exact: true }).first()
      .click({ timeout: SHOWN_MS });
    await field.waitFor({ state: "hidden", timeout: SHOWN_MS });
  }

  /**
   * The dialog that is open, or null when none is.
   */
  async open(): Promise<OpenDialog | null> {
    return JSON.parse(await this.#page.evaluate<string>(OPEN_DIALOG));
  }

  /**
   * Leaves the open dialog with Escape, and waits until it is gone.
   */
  async leaves(): Promise<void> {
    await this.#page.keyboard.press("Escape");
    await eventually(
      async () => await this.open() === null,
      "the dialog to be gone",
      SHOWN_MS,
      LOOK_MS,
    );
  }

  /**
   * Clicks where the button called `name` is drawn, whatever lies over it.
   */
  async clicksWhere(name: string): Promise<void> {
    await this.#clicksMiddle(this.#page.getByRole("button", { name }).first(), name);
  }

  /**
   * Clicks where the title bar draws its window button called `name`, whatever lies over it.
   */
  async clicksWindowButton(name: string): Promise<void> {
    const button = this.#page.locator(`[data-titlebar] button[aria-label="${name}"]`).first();
    await button.waitFor({ state: "visible", timeout: SHOWN_MS });
    await this.#clicksMiddle(button, name);
  }

  /**
   * What is shown behind a dialog, as words that change when a page or a menu opens or closes.
   */
  async seesBehind(): Promise<string> {
    return await this.#page.evaluate<string>(BEHIND);
  }

  /**
   * What the title bar has asked of the window, in order.
   */
  async windowAsked(): Promise<string[]> {
    return JSON.parse(await this.#page.evaluate<string>(`JSON.stringify(window.${SHELL_ASKED})`));
  }

  /**
   * Presents the board, and waits for its first slide to stand still.
   */
  async presents(): Promise<void> {
    await this.picks("Present", []);
    await this.#page.locator("[data-presentation]").first()
      .waitFor({ state: "visible", timeout: SHOWN_MS });
    await this.#place.window().stillPicture();
  }

  /**
   * Clicks the words `text` on the slide.
   */
  async clicksOnSlide(text: string): Promise<void> {
    await this.#clicksMiddle(this.#page.getByText(text, { exact: true }).first(), text);
  }

  /**
   * Clicks the middle of `target`, called `name`, with the pointer: what lies over it gets the
   * click, as it does under a person's hand.
   */
  async #clicksMiddle(
    target: MediaLocator,
    name: string,
    button: "left" | "right" = "left",
  ): Promise<void> {
    const box = await target.boundingBox();
    if (box === null) throw new ScenarioError("scenario.invalid", `"${name}" is not drawn`);
    await this.#page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button });
  }
}
