# @notorious/plugin-templates

The templates plugin (a request, ADR-0232; a request; built-in templates, ADR-0242): a vault's
templates, style presets and brand colors as commands a person or an agent runs (which are also MCP
tools), and Save as template, the Templates dialog and placing a template on the board. It is the
ninth feature moved into a package of its own (ADR-0364, ADR-0380); its manifest is the `templates`
row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and its MCP gateway.
- `module.ts`: `TEMPLATES_PAGE`, everything the plugin hands the page.
- `src/templateCommands.ts`: `vault.template.save`, `.rename`, `.remove`, `.copy`, `.list` and
  `.read`; `vault.style.preset.list`, `.save`, `.rename` and `.remove`; `vault.brand.color.list`,
  `.add`, `.rename`, `.remove` and `.reorder`; and the view commands
  `app.selection.save_style_preset`, `app.selection.apply_style_preset`, `app.save_template.open`,
  `app.templates.open` and `app.template.place`.
- `src/templateHandlers.ts`: the view commands as the page runs them, the presets through the style
  panel's steps (`PluginPort.savePreset`, `applyPreset`), the templates through the board's part.
- `src/templatesBoardPart.ts`: the part each open board keeps: it opens Save as template on the
  selection, named from the first block (`blockText`), opens the list, and places a template, its
  fragment read from the vault (`request`) and pasted as a copy is (`paste`).
- `src/templateShown.ts`: which dialog is open and the board it acts on, cleared when the board
  closes.
- `src/templateBoardDialogs.tsx`, `src/templateDialog.tsx`, `src/templatesDialog.tsx`,
  `src/templateNames.ts`: the Save as template and Templates dialogs drawn over the board
  (`boardDialogs`), and the checks of a template's name and description.

## What stays the core's

The core's answers to the commands (`packages/core/src/templates.ts`, `stylePresets.ts`,
`brandColors.ts`), the vault's format, the protocol's shapes and the model's built-in templates; the
starting points, the sample project and vault home's New board with From a template
(`packages/app/src/templateList.ts`, `startingMenu`), which notes and links rely on (ADR-0035); the
style panel, palettes and Apply preset rows, which read the vault's presets and brand colors; and
the shared menus' rows, which name the plugin's commands and show only while it is on. The plugin's
words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's second script
carries, said through its words part (`src/templatesWords.ts`), which its `PagePlugin` hands the
page, and `tests/templatesWords.test.ts` reads every one in the accented and mirrored languages.

## Tests and stories

`tests/` holds the commands', handlers', board part's, names' and dialogs' tests; the core's answers
are tested through the app's composition (`apps/desktop/tests/templatesThroughCore.test.ts`,
`stylePresetsThroughCore.test.ts`, `brandColorsThroughCore.test.ts`).
`stories/templates.stories.tsx` draws the dialogs in both themes and in the two pseudo-languages
(`Board/Templates`).
