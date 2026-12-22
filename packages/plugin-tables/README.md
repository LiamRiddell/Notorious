# @notorious/plugin-tables

The tables plugin (a request, ADR-0331): a block of rows and typed columns (text, number, date,
choice, person, link), each row able to hold files, shown as a grid or as a card per row, sorted,
filtered and grouped the same way for everyone, added with the rail's Table tool (Y). It is the
second plugin that owns a block kind, following the stamps plugin's pattern (ADR-0364 addendum,
ADR-0368); its manifest is the `tables` row of `@notorious/plugins`, which names this package as its
`codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin` and
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/page.ts`, `model.ts` and, for its commands, `core.ts`) does (ADR-0389).

## What is here

- `module.ts`: `TABLES_PAGE`, everything the plugin hands the page, and `TABLE_KIND`, its one
  `BlockKindPart`.
- `commands.ts` (`@notorious/plugin-tables/commands`): `TABLES_COMMANDS`, the `board.table.*`
  commands and their plans, data only, for the core, its MCP gateway and the app's board worker
  (ADR-0389), with a row's Attach files and Download view commands (ADR-0400).
- `model.ts` (`@notorious/plugin-tables/model`): `TABLES_MODEL`, the plugin's model part, with the
  table's definition and writers, for every process that reads a board (ADR-0368).
- `src/tableDefinition.ts`: the table's definition (`TABLE`) and its Markdown, CSV and JSON Canvas
  writers.
- `src/tablesModel.ts`: `TABLES_MODEL`, data and pure functions with no I/O.
- `src/tableDrawing.ts`: how the canvas draws a table far out and at the middle level of detail, its
  covers and its folded header.
- `src/tableView.ts`: the table's view: its add tool, card, title editor and toolbar.
- `src/tableCard.tsx`: the card close up, its grid or its cards, and its folded header.
- `src/tableCellLayer.tsx`: the cells the board's cell editor holds, drawn over the card.
- `src/tableTitleEditor.tsx`: the table's name, edited in its title bar.
- `src/tableToolbar.tsx`, `src/tableMenus.ts`, `src/tableFilters.ts`, `src/tablePanels.tsx`: the
  toolbar's sections, the sort, group, column and row menus, the filters and their popovers.
- `src/tableFileMenus.ts`, `src/tableFilesPanel.tsx`: a row's files in the toolbar and their
  popover.
- `src/tableWords.ts`: the message ids the menus and the card read.
- `src/tableCommands.ts`, `src/tablePlans.ts`, `src/tableAdd.ts`, `src/tableFilePlans.ts`: the
  `board.table.*` commands and how each plans its `tableEdit` edits against the board.
- `src/tableCells.ts`: the cell editor, the plugin's board editor (`BoardEditor`): a held cell, the
  keys that move, edit and empty it, taken before the board's own, and an edit sent as it is typed.
  It also answers a drop on a row and runs a row's Attach files and Download (ADR-0400).
- `src/rowFiles.ts`: a row's files: attaching chosen or dropped files, each read and refused by name
  before the core keeps it, saving one outside the vault, and the drop target on a row, all through
  the board editor's host.
- `src/tableFileViewCommands.ts`, `src/tableFileHandlers.ts`: `app.table.row.attach` and
  `app.table.file.download`, in the `./commands` entry, and their handlers, which reach the board's
  editor through `PluginPort.editorCommand`.
- `src/cellSender.ts`, `src/cellKeys.ts`, `src/cellReading.ts`, `src/cellWords.ts`: a cell's sender,
  its keys, its text and place as the editor reads them, and the words it says.
- `src/tablesPage.ts`: the parts as the page takes them.

## What stays the core's

A table's data is read by every process whatever the switch, so it is not here: the protocol's
`TABLE_DATA` and its changes, the board's parts (`tableStore.ts`), the readers of what a table holds
(`tableValues.ts`) and its layout (`tableLayout.ts`, `tableGrid.ts`, `tableCards.ts`,
`tableCardCells.ts`, `foldedTable.ts`) are `@notorious/model`'s, and the undo of a table's change
(`tableInverse.ts`) is `@notorious/commands`'. The held cell's contract the toolbar, the card layer
and the cell layer read (`CellSource`, `TableCellsContext`) is `@notorious/app`'s, as are the
clipboard's cells pasted as stickies (`clipboardTables.ts`, never a table) and keeping and writing a
row's files (`file.store`, `vault.file.store` and `app.table.file.save`, which check each file again
in the vault worker's fence, `editorFiles.ts` on the page's side). Search reads a table's cells from
the stored data through the core's readers, never through this package. A process composed without
this package keeps a stored table byte for byte as a kind it does not know. The plugin's words are
its own (ADR-0401): its English is `words.ts` (`./words`), which the app's second script carries,
said through its words part (`src/tablesWords.ts`), which its `PagePlugin` hands the page, and
`tests/tablesWords.test.ts` reads every one in the accented and mirrored languages.
