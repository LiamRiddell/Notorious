# @notorious/plugin-stamps

The stamps plugin (a request, ADR-0330): a small round mark from a fixed set (a thumbs up or down, a
+1, a check, a cross, a heart, a star, a question or an exclamation mark, a number from 1 to 9)
placed anywhere on the board with the rail's Stamp tool (K). It is the first plugin that owns a
block kind, and the worked example of the block-kind part (ADR-0364 addendum); its manifest is the
`stamps` row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin` and
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/page.ts`) does. It has no commands of its own, so the core's list does not
name it: a stamp is placed by `board.block.add` and changed by `board.block.style`.

## What is here

- `module.ts`: `STAMPS_PAGE`, everything the plugin hands the page, and `STAMP_KIND`, its one
  `BlockKindPart`.
- `model.ts` (`@notorious/plugin-stamps/model`): `STAMPS_MODEL`, the plugin's model part, with the
  stamp's definition, faces and helpers, for every process that reads a board (ADR-0368).
- `src/stampDefinition.ts`: the stamp's definition (`STAMP`), its faces (`STAMP_FACES`) and its
  Markdown, CSV and JSON Canvas writers.
- `src/stampsModel.ts`: `STAMPS_MODEL`, data and pure functions with no I/O.
- `src/stampDrawing.ts`: how the canvas draws a stamp, far out and near, and what a press on it
  hits.
- `src/stampView.ts`: the stamp's view: its add tool, card, toolbar and instance.
- `src/stampCard.tsx`: the card close up, the same disc the canvas draws.
- `src/stampLooks.ts`: each stamp's words, group and glyph, registered with the kit.
- `src/stampToolChoices.ts`: the Stamp flyout's choices and the style a click places.
- `src/stampToolbar.ts`: the toolbar's Stamp menu.
- `src/stampSimilar.ts`: Select similar's words, "All thumbs up stamps".
- `src/stampsPage.ts`: the parts as the page takes them.

## What stays the core's

The stamp's wire shape is read by every process whatever the switch, so it is not here: the stamp
names (`STAMPS`) and the style field are the protocol's. Its definition and writers are this
package's and reach every process through the app's list of model parts
(`apps/desktop/plugins/model.ts`), so a process composed without this package keeps a stored stamp
byte for byte as a kind it does not know. The plugin's words are its own (ADR-0401): its English is
`words.ts` (`./words`), which the app's second script carries, said through its words part
(`src/stampsWords.ts`), which its `PagePlugin` hands the page, and `tests/stampsWords.test.ts` reads
every one in the accented and mirrored languages.
