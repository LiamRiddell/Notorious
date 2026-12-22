/**
 * @module
 * A plugin's own words (ADR-0401). A plugin package writes its English in its `./words` entry, a
 * `PluginWordsSlice` that imports nothing, and says it through the words part `pluginWords` makes
 * here, typed by that slice, so a misspelt id does not compile. The words are not in the page's
 * first script: the app's composition lists every plugin's slice (`apps/desktop/plugins/words.ts`)
 * for the second script, which carries them with the core's slices (ADR-0275), and the page brings
 * in a plugin's words only while it is on. The tests and Storybook hand them in from the same list
 * (`handInPluginWords`), so a plugin's views draw in every language there, the pseudo-languages
 * included.
 *
 * ```mermaid
 * flowchart LR
 *   WORDS["plugin-x/words.ts: its English"] --> LIST["apps/desktop/plugins/words.ts"]
 *   LIST --> SECOND["the second script: pluginWords"]
 *   SECOND -->|"the plugin is on"| TRANSLATOR["the page's translator"]
 *   PART["pluginWords(plugin): translate, useTranslate, worded"] --> TRANSLATOR
 *   LIST -->|"tests and Storybook: handInPluginWords"| TRANSLATOR
 * ```
 */
import type { MessageValues } from "@notorious/i18n";
import type { PluginId } from "@notorious/plugins";
import { appTranslator, type PluginWordsSlice, useAnyTranslate } from "../language.ts";
import { wordedWith } from "../blocks/shared/worded.ts";

export type { PluginWordsSlice };

/**
 * What a plugin's words part says to the page: whose words it says. The page brings that plugin's
 * slice in while the plugin is on.
 */
export interface PluginWordsPart {
  readonly plugin: PluginId;
}

/**
 * A plugin's words part: its words said in the language shown, by the ids of its own slice.
 */
export interface PluginWords<Id extends string> extends PluginWordsPart {
  /**
   * One message in the language shown, for code that draws no React.
   */
  translate(id: Id, values?: MessageValues): string;
  /**
   * The translate function for a component, which draws again when the language changes.
   */
  useTranslate(): (id: Id, values?: MessageValues) => string;
  /**
   * `shape` with its `label` said in the language shown each time it is read, as the core's
   * `worded` makes a control, a row or a choice declared once at load.
   */
  worded<Shape extends { readonly label: string }>(
    id: Id,
    shape: Omit<Shape, "label">,
    values?: MessageValues,
  ): Omit<Shape, "label"> & { readonly label: string };
}

/**
 * The words part of the plugin whose slice is `Slice`, typed by its ids. The plugin's code imports
 * its slice as a type only, so the English stays out of the first script:
 *
 * ```ts
 * import type { TIMERS_WORDS } from "../words.ts";
 * export const TIMER_WORDS = pluginWords<typeof TIMERS_WORDS>("timers");
 * ```
 */
export function pluginWords<Slice extends PluginWordsSlice>(
  plugin: Slice["plugin"],
): PluginWords<keyof Slice["english"] & string> {
  return Object.freeze({
    plugin,
    translate: (id: string, values?: MessageValues) => appTranslator.translate(id, values),
    useTranslate: useAnyTranslate,
    worded: <Shape extends { readonly label: string }>(
      id: string,
      shape: Omit<Shape, "label">,
      values?: MessageValues,
    ) => wordedWith<Shape>(() => appTranslator.translate(id, values), shape),
  });
}
