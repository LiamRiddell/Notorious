# @notorious/plugin-stickies

The stickies plugin (a request, ADR-0384): the colored square or rectangle of short text a board is
brainstormed with, placed with the rail's Sticky tool (N), in sixteen colors and three sizes, many
at once with Bulk mode, and the next one beside it with Tab. It is the second plugin that owns a
block kind, after the stamps plugin, and follows its shape (ADR-0364 addendum, ADR-0368); its
manifest is the `stickies` row of `@notorious/plugins`, which names this package as its
`codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page`, `@notorious/app/noteEditor` and `@notorious/app/fieldEditor` (from the
sticky's editor only, loaded on the first edit), and React. No core package imports it; the app's
composition (`apps/desktop/plugins/`) does.

## What is here

- `module.ts`: `STICKIES_PAGE`, everything the plugin hands the page, `STICKY_KIND`, its one
  `BlockKindPart`, its commands and handlers, and the sticky's tone for the story harness.
- `commands.ts` (`@notorious/plugin-stickies/commands`): `STICKIES_COMMANDS` and their plans, for
  the core, its MCP gateway and the board worker.
- `model.ts` (`@notorious/plugin-stickies/model`): `STICKIES_MODEL`, the plugin's model part, with
  the sticky's definition, its text rule and its JSON Canvas color.
- `src/stickyDefinition.ts`: the sticky's definition (`STICKY`), its style and its Markdown, CSV and
  JSON Canvas writers.
- `src/stickiesModel.ts`: `STICKIES_MODEL`, data and pure functions with no I/O.
- `src/stickyCommands.ts`: `board.sticky.shape`, `board.sticky.size`, `board.sticky.add_next` and
  `app.sticky.bulk`.
- `src/stickyPlans.ts`: how the three edits plan against a board.
- `src/stickyHandlers.ts`: Bulk mode's handler, run on the port's `bulkStickies`.
- `src/stickyDrawing.ts`: how the canvas draws a sticky, its text fitted to its room, its author
  line and the room for its tags.
- `src/stickyView.ts`: the sticky's view: its add tool, card, editor, toolbar and instance.
- `src/stickyCard.tsx`, `src/stickyEditor.tsx`, `src/stickyAuthorLine.tsx`: the card, the editor
  where it sits and the author line.
- `src/stickyFittedText.ts`: the card's and the editor's box and text, fitted as the canvas fits it.
- `src/stickyTone.ts`: the kit Sticky's tone and a stored color's edge.
- `src/stickyToolChoices.ts`: the Sticky flyout's colors and sizes and what a click places.
- `src/stickyToolbar.ts`: the toolbar's shape, size, Aa, Show author and Tags rows.
- `src/stickiesPage.ts`: the parts as the page takes them.

## What stays the core's

A sticky is the board's data whatever the switch, so its data is not here: its wire shape (the
kind's name, `STICKY_SHAPES` and its style fields) is the protocol's; its shapes and sizes
(`stickySize` and the rest, `@notorious/model/blocks`) and its sixteen colors (the palette) are the
model's, since the board's own paste (`board.clipboard.paste`) takes a sticky's color and size and
pastes lines and cells as stickies; the board schema steps that shaped stickies (`squareStickies`
and the rest) are the core chain's; and a sticky's tags are the board's (a request's seam), their
chips drawn by the core's `tagChips.ts` in the canvas's row (`CHIP_ROW`, `CHIP_INSET`) with this
plugin and the tags plugin on or off. Converting a sticky, a text block and a note into one another,
the Find filter's Stickies and the rail's Bulk mode panel are the core's readers, which read the
sticky's definition and view when asked. The definition reaches every process through the app's list
of model parts (`apps/desktop/plugins/model.ts`), so a stored sticky loads, saves, merges and
exports byte for byte with the plugin off, drawn as its read-only placeholder. The plugin's words
are its own (ADR-0401): its English is `words.ts` (`./words`), data the app's second script carries,
and every file here says them through its words part, `src/stickyWords.ts`, which `STICKIES_PAGE`
hands the page; the editor's field labels are functions that say them. `tests/stickyWords.test.ts`
reads the toolbar, the rail's choices, the add tool and Bulk mode in the accented and mirrored
languages.

## Tests

The plugin's own parts are tested here. The core packages' tests that use a sticky as their example
card join it through the test tooling (`#sticky-kind`, `#sticky-drawing`, `#sticky-page`), as the
app joins it in every process (ADR-0384); the sticky's commands through a real board actor are
tested in `apps/desktop/tests/` and `apps/desktop/plugins/tests/`.
