/// <reference lib="dom" />
/**
 * @module
 * A plugin's view in the two pseudo-languages (ADR-0272, ADR-0401): the play waits until the page
 * shows each of the plugin's words named, accented as the language writes them, and the page is
 * written in that language's direction. A plugin's words come from its own package, which
 * Storybook's preview hands in from the app's composition (`apps/desktop/plugins/words.ts`), so a
 * plugin's story checks them here the way the app's language stories check the core's.
 */
import { accent } from "@notorious/i18n";
import { PLUGIN_WORDS } from "../../apps/desktop/plugins/words.ts";
import { expectEqual, expectTrue } from "./assertions.ts";

/**
 * The two pseudo-languages a plugin's view is drawn in.
 */
export type PseudoLanguage = "en-XA" | "ar-XB";

/**
 * The English of `id` in the plugin words the composition lists, or undefined.
 */
function englishOf(id: string): string | undefined {
  for (const slice of PLUGIN_WORDS) {
    if (Object.hasOwn(slice.english, id)) return slice.english[id];
  }
  return undefined;
}

/**
 * Waits, up to three seconds, until the page shows `text`.
 */
async function waitForText(page: HTMLElement, text: string): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    if ((page.textContent ?? "").includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, `the page shows "${text}"`);
}

/**
 * The play of a plugin's view in `language`: the page shows each of `ids` (messages with no
 * arguments) accented, and is written right to left in the mirrored language.
 */
export function speaksPluginWords(
  language: PseudoLanguage,
  ids: readonly string[],
): (context: { readonly canvasElement: HTMLElement }) => Promise<void> {
  return async (context) => {
    const page = context.canvasElement.ownerDocument.body;
    for (const id of ids) {
      const english = englishOf(id);
      expectTrue(english !== undefined, `${id} is a plugin's word`);
      await waitForText(page, accent(english ?? id));
    }
    const { dir: direction } = context.canvasElement.ownerDocument.documentElement;
    expectEqual(direction, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
  };
}
