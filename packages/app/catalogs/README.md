# Language catalogs

One JSON file per language the app ships, named for its code (`fr.json`). English is not here: it is
written in [`../src/messages/core.ts`](../src/messages/core.ts) and the slices under
[`../src/messages/lazy/`](../src/messages/lazy), joined in
[`../src/messages/english.ts`](../src/messages/english.ts), so its ids are a type and it is always
complete. A plugin package's words are its own `words.ts`, listed in
[`apps/desktop/plugins/words.ts`](../../../apps/desktop/plugins/words.ts) (ADR-0401); a language's
file holds their ids too. No other language ships yet, which languages do is the maintainer's
decision, so this folder holds only this guide.

## Adding a language

1. Copy the English messages into `<code>.json`:

   ```json
   { "format": 1, "language": "fr", "messages": { "settings.language.title": "Langue" } }
   ```

2. Translate the text. Keep every `{name}` and `{n, plural, ...}` argument as English has it; a
   plural lists the categories the language needs (`one`, `few`, `many`...) and always `other`.
   `'{'` writes a brace and `''` an apostrophe. Leave a message out to show it in English.
3. Add the language to `SHIPPED_LANGUAGES` in `packages/i18n/src/language.ts` with its name in
   itself, and its code to the `language` choices in `packages/protocol/src/coreApp*.ts`.
4. Run `deno task test packages/app/tests/messages.test.ts`. It refuses a message English lacks, a
   changed argument, and an entry the loader would leave out (a control or direction-changing
   character, an unreadable message).

A right-to-left language also needs the kit's chrome mirrored; see languages.md.
