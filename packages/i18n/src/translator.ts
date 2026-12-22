/**
 * @module
 * The translator (ADR-0272): the one interface the app reads its words through. English is held
 * in memory from the start and is complete; any other language is fetched by the `load` function
 * the host gives, read through the catalog schema, and used message by message, falling back to
 * English for any message it lacks. A language that cannot be loaded, is refused or does not
 * exist leaves English showing. Nothing here throws.
 *
 * ```mermaid
 * flowchart LR
 *   UI["translate(id, values)"] --> CUR["current catalog"]
 *   CUR -->|"missing or unreadable"| EN["English source"]
 *   EN -->|"missing"| ID["the id itself"]
 *   USE["use(language)"] -->|"load(language)"| HOST["host: reads a file"]
 *   HOST --> SCHEMA["parseCatalogText"]
 *   SCHEMA -->|"refused"| EN
 * ```
 */
import { type Catalog, parseCatalogText } from "./catalog.ts";
import {
  type Direction,
  directionOf,
  isLanguageTag,
  type LanguageEntry,
  PSEUDO_LANGUAGES,
  SHIPPED_LANGUAGES,
  SOURCE_LANGUAGE,
} from "./language.ts";
import { formatMessage, type MessageValues } from "./message.ts";
import { accent } from "./pseudo.ts";

/**
 * Fetches the text of the catalog file for a language, or undefined when there is none. It
 * may reject; the translator treats that as no file.
 */
export type CatalogLoader = (language: string) => Promise<string | undefined>;

/**
 * What a translator is made from.
 */
export interface TranslatorOptions {
  /**
   * The English catalog, complete.
   */
  readonly source: Catalog;
  /**
   * Reads the file of any other language.
   */
  readonly load: CatalogLoader;
  /**
   * The languages that have a catalog, English first. The default is the shipped list.
   */
  readonly languages?: readonly LanguageEntry[];
}

/**
 * What the translator shows at one moment.
 */
export interface Translation {
  readonly language: string;
  readonly direction: Direction;
}

/**
 * The interface the app reads words through.
 */
export interface Translator {
  /**
   * The language shown now, and the way it is written.
   */
  readonly current: Translation;
  /**
   * The message with this id in the language shown, or in English, or the id when no catalog
   * has it. Arguments are inserted as text.
   */
  translate(id: string, values?: MessageValues): string;
  /**
   * Shows another language: loads its catalog if it is not loaded, then switches. A language
   * that is unknown or cannot be read leaves English showing. Resolves to the language shown.
   */
  use(language: string): Promise<string>;
  /**
   * Calls `listener` after each change of language; returns a function that stops it.
   */
  subscribe(listener: () => void): () => void;
  /**
   * What went wrong with the last language asked for, in words that repeat none of its file;
   * undefined when it loaded or was never asked for.
   */
  readonly problem: string | undefined;
  /**
   * Adds English messages that were not in the source, as the screens that are rarely open
   * bring theirs in (a slice, named `name`). They answer ids the source lacks, in English and
   * as the base of the pseudo-languages; a language's own file already holds them all. Calls
   * the listeners, so the screens draw again with the words. A second call with the same name
   * replaces the first.
   */
  provide(name: string, messages: Catalog): void;
  /**
   * Whether the slice `name` has been provided.
   */
  provided(name: string): boolean;
}

const ENGLISH: Translation = Object.freeze({ language: SOURCE_LANGUAGE, direction: "ltr" });

/**
 * Makes a translator showing English.
 */
export function createTranslator(options: TranslatorOptions): Translator {
  return new CatalogTranslator(options);
}

/**
 * The translator over a source catalog and a loader.
 */
class CatalogTranslator implements Translator {
  readonly #options: TranslatorOptions;
  readonly #loaded = new Map<string, Catalog>();
  readonly #listeners = new Set<() => void>();
  readonly #slices = new Map<string, Catalog>();
  #shown: Translation = ENGLISH;
  #catalog: Catalog;
  #decorate: ((text: string) => string) | undefined;
  #problem: string | undefined;
  #latest = 0;

  constructor(options: TranslatorOptions) {
    this.#options = options;
    this.#catalog = options.source;
  }

  get current(): Translation {
    return this.#shown;
  }

  get problem(): string | undefined {
    return this.#problem;
  }

  // The calls below are arrow functions held in fields, so they can be passed around on
  // their own (a React hook takes `subscribe` as a value) without losing the translator.
  readonly translate = (id: string, values?: MessageValues): string => {
    const parts = this.#catalog.message(id) ?? this.#english(id);
    if (parts === undefined) return id;
    try {
      return formatMessage(parts, values, {
        language: this.#shown.language,
        isolate: this.#shown.direction === "rtl",
        decorate: this.#decorate,
      });
    } catch (error) {
      // The id stands in for the message, and the failure goes to the page's watchdog.
      reportError(error);
      return id;
    }
  };

  readonly use = async (language: string): Promise<string> => {
    const ticket = ++this.#latest;
    this.#problem = undefined;
    const entry = findLanguage(this.#options.languages ?? SHIPPED_LANGUAGES, language);
    const found = entry === undefined ? undefined : await this.#catalogFor(entry);
    // A newer request replaced this one while its file was loading: that one wins.
    if (ticket !== this.#latest) return this.#shown.language;
    if (entry === undefined) {
      this.#problem = isLanguageTag(language) ? "has no catalog" : "is not a language";
      this.#show(ENGLISH, this.#options.source);
    } else if (entry.pseudo === true) {
      this.#show(
        { language: entry.code, direction: entry.direction },
        this.#options.source,
        accent,
      );
    } else if (typeof found === "string" || found === undefined) {
      this.#problem = found ?? "could not be loaded";
      this.#show(ENGLISH, this.#options.source);
    } else {
      this.#show({ language: entry.code, direction: directionOf(entry.code) }, found);
    }
    return this.#shown.language;
  };

  readonly provide = (name: string, messages: Catalog): void => {
    this.#slices.set(name, messages);
    // A new object, so a hook that reads `current` sees a change and draws again.
    this.#show({ ...this.#shown }, this.#catalog, this.#decorate);
  };

  readonly provided = (name: string): boolean => this.#slices.has(name);

  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /**
   * The English message with this id: the source's, or a provided slice's.
   */
  #english(id: string): ReturnType<Catalog["message"]> {
    const own = this.#options.source.message(id);
    if (own !== undefined) return own;
    for (const slice of this.#slices.values()) {
      const found = slice.message(id);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  #show(next: Translation, using: Catalog, decorator?: (text: string) => string): void {
    this.#shown = next;
    this.#catalog = using;
    this.#decorate = decorator;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        // A listener that fails never stops the others, or the change; it is reported.
        reportError(error);
      }
    }
  }

  /**
   * The catalog to show for a language: English's own for English and the pseudo languages, a
   * loaded one, or the reason one cannot be had.
   */
  async #catalogFor(entry: LanguageEntry): Promise<Catalog | string> {
    const { source, load } = this.#options;
    if (entry.code === SOURCE_LANGUAGE || entry.pseudo === true) return source;
    const kept = this.#loaded.get(entry.code);
    if (kept !== undefined) return kept;
    let file: string | undefined;
    try {
      file = await load(entry.code);
    } catch (error) {
      // The language is refused with this reason, and why it could not be loaded is reported.
      reportError(error);
      return "could not be loaded";
    }
    if (file === undefined) return "has no catalog file";
    const read = parseCatalogText(file, entry.code);
    if (!read.ok) return `has a catalog that ${read.problem}`;
    this.#loaded.set(entry.code, read.catalog);
    return read.catalog;
  }
}

function findLanguage(
  available: readonly LanguageEntry[],
  code: string,
): LanguageEntry | undefined {
  if (typeof code !== "string") return undefined;
  const lower = code.toLowerCase();
  return [...available, ...PSEUDO_LANGUAGES].find((entry) => entry.code.toLowerCase() === lower);
}
