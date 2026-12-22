# @notorious/plugin-arranging

The arranging plugin: the ways a person or an agent lays blocks out. Align, distribute and tidy line
blocks up, space them evenly and lay them out as a grid; layout lays them out by their connectors or
by size; separate moves overlapping blocks apart and overlaps names them; measure answers the gaps
between blocks; arrange restacks blocks and connectors; and flip mirrors them. It is the sixth
feature moved into a package of its own (ADR-0364, ADR-0376); its manifest is the `arranging` row of
`@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands and their plans, data only, for the core, its MCP gateway and the
  board worker.
- `module.ts`: `ARRANGING_PAGE`, everything the plugin hands the page.
- `src/arrangingEdits.ts`, `src/arrangingRequests.ts`, `src/arrangingViews.ts`: the seven edits, the
  two reads and the four view commands with their inputs and keys; `src/arrangingCommands.ts` joins
  them as the plugin's `CommandPlugin`.
- `src/alignPlans.ts`, `src/layoutPlans.ts`, `src/arrangePlan.ts`, `src/flipPlans.ts`,
  `src/overlapPlans.ts`, `src/measurePlans.ts`: how each edit plans against the board (`PlanBoard`)
  and how each read answers from the board's reply.
- `src/alignSelection.ts`, `src/arrangeSelection.ts`, `src/flipSelection.ts`,
  `src/arrangingHandlers.ts`: how the view commands run on the board's port, through
  `PluginPort.selectionEdits`; `src/arrangingPage.ts` hands them in.

## What stays the core's

The layout engines and the arrange, flip and overlap rules (`@notorious/model/blocks`); the stacking
order, flipped flags and places the edits write, which are the board's data whatever the switch;
`MAX_LAYOUT_BLOCKS`, which bounds the core's `board.image.match_size` too; and the rows that run the
commands: the selection toolbar's Align section (`ALIGN_SECTION`, listed by every kind's view), the
Layout menu and the selection menu's Arrange and Flip rows, each shown only while the plugin is on.
See plugins.md, "The arranging plugin's seam".

The words the rows and the handlers say are still the app's.

## Words

The plugin's one word of its own, Select two or more blocks, is its `words.ts` (`./words`), said
through its words part (`src/arrangingWords.ts`, ADR-0401); the Align section's words stay the
core's.
