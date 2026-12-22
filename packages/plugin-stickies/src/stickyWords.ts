/**
 * @module
 * The stickies plugin's words part (ADR-0401): its words said in the language shown, typed by the
 * ids of its own slice (`../words.ts`), which it imports as a type only, so the English stays out
 * of the page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { AuthorWords } from "@notorious/model/blocks";
import type { STICKIES_WORDS } from "../words.ts";

/**
 * The stickies plugin's words part, handed to the page in `STICKIES_PAGE`.
 */
export const STICKY_WORDS = pluginWords<typeof STICKIES_WORDS>("stickies");

/**
 * A stickies message id.
 */
export type StickyWordId = keyof typeof STICKIES_WORDS.english;

/**
 * One of the stickies plugin's messages in the language shown, and a control, row or choice whose
 * label is said each time it is read.
 */
export const { translate, worded } = STICKY_WORDS;

/**
 * A sticky's author words from the catalog (#1891), said in the language shown each time they are
 * read: the label of a sticky with no author, and an agent's name.
 */
export const STICKY_AUTHOR_WORDS: AuthorWords = Object.freeze({
  get unknown(): string {
    return translate("sticky.author.unknown");
  },
  agent: (name: string): string => translate("sticky.author.agent", { name }),
});
