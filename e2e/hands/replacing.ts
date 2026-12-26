/**
 * @module
 * How the person of a `@window` scenario replaces words on the open board (#4187): the find bar
 * opened with its key, its two fields filled in with the keyboard, and its button pressed.
 */
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";

/**
 * How long a part of the find bar has to show, in milliseconds.
 */
const SHOWN_MS = 30_000;

/**
 * What the find bar needs of its place: the page of the person's window. Asking for the window
 * throws in a run that has none.
 */
interface BarPlace {
  window(): { readonly page: Pick<MediaPage, "keyboard" | "getByRole"> };
}

/**
 * The find bar of the person's window.
 */
export class FindBar {
  readonly #place: BarPlace;

  /**
   * Makes the find bar of the scenario at `place`. It is opened when words are replaced.
   */
  constructor(place: BarPlace) {
    this.#place = place;
  }

  /**
   * Replaces every `find` on the open board with `replacement`, all at once. Fails when a part of
   * the bar is not there, which is how a build that holds replacing back looks.
   */
  async replacesAll(find: string, replacement: string): Promise<void> {
    const { page } = this.#place.window();
    await page.keyboard.press("Control+H");
    const fields = [
      [page.getByRole("searchbox", { name: "Find on the board", exact: true }), find],
      [page.getByRole("textbox", { name: "Replace with", exact: true }), replacement],
    ] as const;
    for (const [field, words] of fields) {
      await field.click({ timeout: SHOWN_MS });
      await page.keyboard.type(words, { delay: 10 });
    }
    const button = page.getByRole("button", { name: "Replace all", exact: true });
    await button.click({ timeout: SHOWN_MS });
  }
}
