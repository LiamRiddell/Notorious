/// <reference lib="dom" />
/**
 * @module
 * The context toolbar in the two pseudo-languages (ADR-0272, #1057): a block is selected on the
 * real board, the toolbar's cells take their names from the catalog in the language the page
 * shows, and the page is written in the direction of that language.
 */
import { accent } from "@notorious/i18n";
import { ENGLISH, type MessageId } from "../../packages/app/src/messages/english.ts";
import { expectEqual } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { selectAndSeeToolbar, toolbarControl } from "./toolbarPlays.ts";

/**
 * The cells a sticky's bar always has, and the message that names each.
 */
const CELLS: readonly (readonly [string, MessageId])[] = [
  ["lock.lock", "bar.lock"],
  ["link-to.link-to", "bar.linkTo"],
  ["more", "bar.more"],
];

/**
 * Selects the block `id` and waits until the toolbar's cells are named in `language`'s words and
 * the page is written in its direction.
 */
export async function toolbarSpeaks(id: string, language: "en-XA" | "ar-XB"): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  for (const [cell, message] of CELLS) {
    const words = accent(ENGLISH[message]);
    await waitUntil(
      () => toolbarControl(cell).getAttribute("aria-label") === words,
      `the ${cell} cell named "${words}"`,
    );
  }
  expectEqual(
    document.documentElement.dir,
    language === "ar-XB" ? "rtl" : "ltr",
    "the page's direction",
  );
}
