# @notorious/i18n

The words the app shows, in the language the person chose: a message catalog behind an interface we
own, the choice of language, and the one module that writes dates, numbers, lists and sort order for
it (ADR-0272, languages.md). It uses only the platform's `Intl`; no third-party library sits behind
it, so it has no adapter package.

May depend on: `@notorious/validation` (see engineering.md). Only `@notorious/app` imports it, so no
export, vault, core or collaboration code can depend on the language.

## What is here

- `src/message.ts`: the message syntax (arguments, numbers, plurals, choices, quoting), read into a
  tree and written out with values inserted as text only.
- `src/catalog.ts`: a catalog, the file format, the checks every entry passes, and the comparison of
  a translation with English.
- `src/language.ts`: the languages, their direction, and how the `language` preference and the
  system's languages choose one.
- `src/translator.ts`: `createTranslator`, English at once and any other language loaded lazily,
  falling back to English and never throwing.
- `src/pseudo.ts`: the accented, longer English the pseudo languages show.
- `src/formats.ts`: `createFormats`, every date, time, number, unit, list and collation.
