/**
 * @module
 * `@notorious/i18n`: the message catalog interface, the language choice and the formatting
 * module (ADR-0272, docs/features/languages.md). The app reads every word it shows through a
 * `Translator`; dates, numbers, lists and sort order through `Formats`.
 */
export {
  Catalog,
  CATALOG_FORMAT,
  catalogOf,
  type CatalogProblem,
  type CatalogReading,
  compareCatalogs,
  entryProblem,
  findDuplicateKey,
  hasForbiddenCharacter,
  MAX_CATALOG_CHARS,
  MAX_ID,
  MAX_MESSAGES,
  MESSAGE_ID,
  parseCatalogText,
  problemsInSource,
  type RejectedEntry,
} from "./src/catalog.ts";
export {
  createFormats,
  type DateStyle,
  type Formats,
  type ListKind,
  NO_VALUE,
  type NumberStyle,
  type UnitStyle,
} from "./src/formats.ts";
export {
  AUTOMATIC,
  chooseLanguage,
  type Direction,
  directionOf,
  isLanguageTag,
  type LanguageEntry,
  PSEUDO_LANGUAGES,
  SHIPPED_LANGUAGES,
  SOURCE_LANGUAGE,
  systemLanguages,
} from "./src/language.ts";
export {
  type ArgumentKind,
  argumentsOf,
  formatMessage,
  MAX_DEPTH,
  MAX_MESSAGE,
  type MessageValues,
  type ParsedMessage,
  parseMessage,
} from "./src/message.ts";
export { accent } from "./src/pseudo.ts";
export {
  type CatalogLoader,
  createTranslator,
  type Translation,
  type Translator,
  type TranslatorOptions,
} from "./src/translator.ts";
