# @notorious/plugin-sub-boards

The sub boards plugin (ADR-0072,
[docs/features/sub-board-links.md](../../docs/features/sub-board-links.md)): New sub board
(`app.board.new_sub_board`) makes an empty board in this board's project, puts a card linking to it
where asked or in the middle of the view, selects the card and opens the new board's name on it. It
is moved into a package of its own by ADR-0364 and ADR-0395; its manifest is the `subBoards` row of
`@notorious/plugins`, which names this package as its `codePackage` and depends on `links`, a core
plugin that is always on.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the command alone, data only, for the core and its MCP gateway.
- `module.ts`: `SUB_BOARDS_PAGE`, everything the plugin hands the page.
- `src/subBoardCommands.ts`: New sub board, which reads the core's `LINK_PLACE_INPUT`.
- `src/subBoardsPage.ts`: how New sub board runs on the board's screen, and the page parts.

## What stays the core's

Everything a board link is: the `boardLink` block kind, its card, drawing and view, opening a board
from a card and the way back (`wayBack.ts`), Link a board, Change board, Restore board and the name
typed on a card (`app.board.rename_link`), the board picker and its New board, and the action that
makes a board and its card (`boardLinkActions.ts`, `subBoardName`), which the picker's New board
shares. The handler reaches that action through `PluginPort.links.newSubBoard`. The vault's boards,
projects and the one-writer rule are unchanged. With the plugin off, a stored card loads, saves,
merges, exports and opens its board as before, and the board it points to stays in the vault's home.

The rows that run New sub board stay the board link view's ways to make a card (`BOARD_LINK_MAKES`):
More blocks on the rail, the board's Add menu and the empty board's More list, each shown only while
the plugin is on (`pluginRows.ts`). A row names the command through `PluginRowCommand`. The words
(`boardLink.newSub`, Labs' title and description) are the core's, which the board link and Labs say
too, so the plugin has no words of its own (ADR-0401). See plugins.md, "The sub boards plugin's
seam".
