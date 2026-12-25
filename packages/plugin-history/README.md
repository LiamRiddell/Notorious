# @notorious/plugin-history

The history plugin (ADR-0362): looking back through a board and taking it back. For a person, the
History panel draws the board's changes as a lane graph, one lane per writer, and shows the board as
it was at a point, read only, under a banner with Back to now (ADR-0191). For an agent and a person,
`vault.board.restore` puts a board back as it was at a point (a request, ADR-0244) and
`vault.board.writer.undo` takes one writer's changes since a time back off it (a request, ADR-0245),
each with a plan that changes nothing. `vault.board.changed.list` lists what others changed on a
board since a point (ADR-0712). The plugin's board part tells the core when a person is at a board,
so the device knows where they last looked (a request, ADR-0719). The plugin is the seventh feature
moved into a package of its own (ADR-0364, ADR-0378); its manifest is the `history` row of
`@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and its MCP gateway.
- `module.ts`: `HISTORY_PAGE`, everything the plugin hands the page.
- `src/historyCommands.ts`: the five board commands, which read the core's inputs, and the History
  panel's three view commands with `app.history.view`'s input, and the three app commands on the
  mark of where a person last looked.
- `src/historyPage.ts`: how the view commands run on the board's screen, and the page parts.
- `src/lookKeeper.ts`: the board part that says a person opened, touched or left a board.
- `src/historyPanel.tsx`: the History view the side panel draws, its body and the banner over a past
  moment.
- `src/historyView.ts`: the lane graph's points, without React.
- `src/historyWindow.tsx`: the lane graph drawing only the points on screen.

## What stays the core's

The vault's change log and the guarantee that every change is kept before it counts; the person's
own undo and redo; the history worker that plans a restore or an author's undo and lists what others
changed; the core's answer to the five board commands (`AppCore.restoreBoard`, `AppCore.undoAuthor`,
`AppCore.changedSince`) and the mark of where a person last looked (`LastLooked`), with the inputs
it reads in `@notorious/commands` and the answers in the protocol; the side panel and its state in
the board store; the page's readers of the board's record (`HistoryReader`, `ActivityFeed`), which
the view reaches through `SidePanelViewProps.record`; and the board's read-only drawing of a past
moment. All of it works the same with the plugin off. The main menu's History row stays in the
shared View menu, and the board menu's stays in Board, dimmed with where to turn History on while
the plugin is off. See plugins.md, "The history plugin's seam".

The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/historyWords.ts`), which its `PagePlugin`
hands the page, and `tests/historyWords.test.tsx` reads every one in the accented and mirrored
languages.
