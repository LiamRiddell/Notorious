/**
 * @module
 * The app's words and formats (ADR-0272, #1057). One translator holds English from the start and
 * fetches any other language the first time it is chosen, through the function the shell binds
 * for the page (`notoriousCatalog`, answering a catalog file's text); a page without it, or a
 * language with no file, shows English. The `language` preference chooses the language, and the
 * page's `lang` and `dir` follow it.
 *
 * ```mermaid
 * flowchart LR
 *   PREF["preferences.language"] --> APPLY["applyLanguage"]
 *   APPLY -->|"chooseLanguage + system languages"| USE["translator.use"]
 *   USE -->|"not English"| BOUND["bound function: catalog text"]
 *   APPLY --> ROOT["html lang and dir"]
 *   USE --> HOOK["useTranslate / useFormats re-render"]
 * ```
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type CatalogLoader,
  catalogOf,
  chooseLanguage,
  createFormats,
  createTranslator,
  type Formats,
  type MessageValues,
  SHIPPED_LANGUAGES,
  systemLanguages,
  type Translator,
} from "@notorious/i18n";
import type { PluginId } from "@notorious/plugins";
import { isNotoriousError } from "@notorious/validation/errors";
import { CORE_MESSAGES } from "./messages/core.ts";
import { setCanvasWords } from "@notorious/canvas";
import type { MessageId } from "./messages/english.ts";
import type { SliceName } from "./messages/lazy.ts";
import type { LazyMessageSource } from "./messages/lazyHost.ts";
import { lazyMessageSource } from "./messages/lazySource.ts";
import { boundFunction } from "./pageBindings.ts";

/**
 * The name the shell binds for the page to ask for a catalog file by language code.
 */
export const CATALOG_BINDING = "notoriousCatalog";

/**
 * The longest language code the page asks the shell for.
 */
const MAX_CODE = 35;

/**
 * A loader that asks the shell's bound function for a language's file, and answers undefined
 * when the page is not inside the app, nothing is bound, or the answer is not text.
 */
export function boundCatalogLoader(scope: unknown): CatalogLoader {
  return async (language) => {
    if (language.length > MAX_CODE) return undefined;
    const bound = boundFunction(scope, CATALOG_BINDING);
    if (bound === undefined) return undefined;
    const answer = await bound(language);
    return typeof answer === "string" ? answer : undefined;
  };
}

/**
 * A translator over English and a loader for the rest. English is the messages the first script
 * carries, plus any slice the source already has in hand (every one, in tests and Storybook; none
 * in the page, where a screen asks for its slice when it opens, ADR-0275).
 */
export function createAppTranslator(
  load: CatalogLoader,
  slices: LazyMessageSource = lazyMessageSource,
): Translator {
  const made = createTranslator({ source: catalogOf("en", CORE_MESSAGES), load });
  for (const [name, messages] of Object.entries(slices.inHand())) {
    made.provide(name, catalogOf("en", messages));
  }
  return made;
}

/**
 * The page's translator.
 */
export const appTranslator: Translator = createAppTranslator(boundCatalogLoader(globalThis));

// The words the canvas draws itself come from the catalog, read when they are drawn (#1838).
setCanvasWords({
  untitled: (noun) =>
    noun === "" ? translate("canvas.untitled") : translate("canvas.untitledNoun", { noun }),
  total: (value) => translate("canvas.total", { total: value }),
  label: () => translate("canvas.label"),
  someone: () => translate("canvas.someone"),
  zoomToCard: () => translate("canvas.zoomToCard"),
  openBoard: () => translate("canvas.openBoard"),
  openLink: () => translate("canvas.openLink"),
  viewAs: () => translate("canvas.viewAs"),
  noAddress: () => translate("canvas.noAddress"),
  groupName: () => translate("canvas.group"),
});

/**
 * Brings in the English messages of a screen that is rarely open, unless they are in hand, and the
 * words of the shown plugins (`wanted`, the composition's by default) that came with them.
 * Rejects with an Error that says why when the second script cannot be had; the screen then
 * shows its ids rather than nothing.
 */
export async function loadMessages(
  name: SliceName,
  translator: Translator = appTranslator,
  slices: LazyMessageSource = lazyMessageSource,
  wanted?: readonly string[],
): Promise<void> {
  if (translator.provided(name)) return;
  const messages = await slices.load(name);
  // The script that carried the slice carried the plugins' words too; the shown plugins' come in
  // first, so a screen that draws a plugin's part once its slice is in finds the part's words.
  bringPluginWords(translator, slices, wanted);
  translator.provide(name, catalogOf("en", messages));
}

/**
 * The plugins whose words the page brings in: those composed with words whose plugin is on
 * (ADR-0401). The page's composition says which (`pageComposition.ts`); none until it does.
 */
let wantedPluginWords: () => readonly string[] = () => [];

/**
 * Says which plugins' words the page brings in, read each time words are brought.
 */
export function wantPluginWords(wanted: () => readonly string[]): void {
  wantedPluginWords = wanted;
}

/**
 * The name a plugin's words are provided under, apart from the core's slices, whose names a
 * plugin's id may share (the templates plugin and the core's `templates` slice).
 */
export function pluginWordsSlice(plugin: string): string {
  return `plugin.${plugin}`;
}

/**
 * Provides the words of each wanted plugin (the composition's, unless `wanted` names them) that the
 * source has in hand and the translator lacks: a plugin that is off, or whose words have not
 * arrived, is left out, so a hidden plugin's words never load. A plugin turned on later is brought
 * when it is (`pageComposition.ts`).
 */
export function bringPluginWords(
  translator: Translator = appTranslator,
  slices: LazyMessageSource = lazyMessageSource,
  wanted: readonly string[] = wantedPluginWords(),
): void {
  const inHand = slices.plugins();
  for (const plugin of wanted) {
    const name = pluginWordsSlice(plugin);
    const words = Object.hasOwn(inHand, plugin) ? inHand[plugin] : undefined;
    if (words !== undefined && !translator.provided(name)) {
      translator.provide(name, catalogOf("en", words));
    }
  }
}

/**
 * One plugin's English words (ADR-0401), as its package's `./words` entry writes them and the
 * composition lists them: whose they are, and the messages by id.
 */
export interface PluginWordsSlice {
  readonly plugin: PluginId;
  readonly english: Readonly<Record<string, string>>;
}

/**
 * Hands in plugins' words directly, for a page with no second script: the tests and Storybook,
 * which compose every plugin and have every word in hand from the start, as they have the core's
 * slices. The page never calls it; its words come with the second script.
 */
export function handInPluginWords(
  slices: readonly PluginWordsSlice[],
  translator: Translator = appTranslator,
): void {
  for (const slice of slices) {
    translator.provide(pluginWordsSlice(slice.plugin), catalogOf("en", slice.english));
  }
}

/**
 * One message in the language shown, for code that draws no React.
 */
export function translate(id: MessageId, values?: MessageValues): string {
  return appTranslator.translate(id, values);
}

/**
 * What a component calls to say a message.
 */
export type Translate = (id: MessageId, values?: MessageValues) => string;

/**
 * The translate function for a component, saying any id: the core's or a plugin's (a plugin reads
 * it typed by its own words, `pluginWords.ts`). The component draws again when the language
 * changes.
 */
export function useAnyTranslate(): (id: string, values?: MessageValues) => string {
  const shown = useSyncExternalStore(
    appTranslator.subscribe,
    () => appTranslator.current,
    () => appTranslator.current,
  );
  // The function changes with the language, so memoized children that take it draw again.
  return useCallback((id, values) => appTranslator.translate(id, values), [shown]);
}

/**
 * The translate function for a component; the component draws again when the language changes.
 */
export function useTranslate(): Translate {
  return useAnyTranslate();
}

/**
 * Whether the screen that says the messages of slice `name` may draw: they are in, or they could not
 * be brought in (then the screen draws with ids, which is poor but works). Asks for them once the
 * screen first draws.
 */
export function useMessagesReady(name: SliceName): boolean {
  const provided = useSyncExternalStore(
    appTranslator.subscribe,
    () => appTranslator.provided(name),
    () => appTranslator.provided(name),
  );
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (provided) return;
    let live = true;
    loadMessages(name).catch((error: unknown) => {
      if (live) setFailed(true);
      // A second script that could not load rejects with a NotoriousError saying why; anything
      // else is a fault of the page's own, thrown on to the watchdog.
      if (!isNotoriousError(error)) throw error;
    });
    return () => {
      live = false;
    };
  }, [name, provided]);
  return provided || failed;
}

/**
 * The formats of the language shown now, for code that draws no React; `zone` names the time zone
 * to write in (tests use UTC), the device's by default. One object is kept for each pair.
 */
export function formatsFor(zone?: string): Formats {
  const language = appTranslator.current.language;
  const key = `${language}\u0000${zone ?? ""}`;
  const kept = FORMATS.get(key);
  if (kept !== undefined) return kept;
  const made = createFormats(language, zone === undefined ? {} : { timeZone: zone });
  if (FORMATS.size >= 16) FORMATS.clear();
  FORMATS.set(key, made);
  return made;
}

const FORMATS = new Map<string, Formats>();

/**
 * The formats of the language shown, for dates, numbers, lists and sort order.
 */
export function useFormats(): Formats {
  const shown = useSyncExternalStore(
    appTranslator.subscribe,
    () => appTranslator.current,
    () => appTranslator.current,
  );
  return useMemo(() => createFormats(shown.language), [shown.language]);
}

/**
 * The part of a document the language is written to.
 */
export interface LanguageRoot {
  readonly documentElement: { lang: string; dir: string };
}

/**
 * Shows a language code (the pseudo-languages included) and writes it as the page's `lang` and
 * `dir`. Resolves to the language shown, which is English when the code cannot be used.
 */
export async function showLanguage(
  code: string,
  translator: Translator,
  root: LanguageRoot,
): Promise<string> {
  const shown = await translator.use(code);
  root.documentElement.lang = translator.current.language;
  root.documentElement.dir = translator.current.direction;
  return shown;
}

/**
 * Shows a language code on the page's translator and writes it to `root`, for a plugin package's
 * tests, which render the plugin's views in any language (`#plugin-words`, ADR-0401).
 */
export function showPageLanguage(code: string, root: LanguageRoot): Promise<string> {
  return showLanguage(code, appTranslator, root);
}

/**
 * Applies the `language` preference: `auto` or a code is chosen among the languages the app
 * ships, following the system's languages for `auto`; anything else is English.
 */
export function applyLanguage(
  preference: unknown,
  translator: Translator,
  root: LanguageRoot,
  system: readonly string[] = systemLanguages(),
): Promise<string> {
  const available = SHIPPED_LANGUAGES.map((entry) => entry.code);
  return showLanguage(chooseLanguage(preference, system, available), translator, root);
}
