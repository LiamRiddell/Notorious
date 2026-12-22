# @notorious/plugin-comments

The comments plugin (a request, ADR-0192; a request, ADR-0188): threads a person or an agent pins to
the board, a block or a connector, with replies, mentions, resolving and each person's unread state;
the ten edits and two reads that change and read them (which are also MCP tools); and the pins,
cards, Comments panel and Comments button that show them. It is the seventh feature moved into a
package of its own (ADR-0364, ADR-0369); its manifest is the `comments` row of `@notorious/plugins`,
which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands and their plans alone, data only, for the core, its MCP gateway and
  the board worker.
- `module.ts`: `COMMENTS_PAGE`, everything the plugin hands the page.
- `src/commentCommands.ts`: the ten `board.comment.*` edits, `board.comment.list` and
  `board.comment.read`, and the view commands `app.comments.toggle`, `.show_resolved`, `.panel` and
  `app.comment.add`.
- `src/commentPlans.ts`: how each edit plans against the board (`PlanBoard`), and the reads' answers
  and filters.
- `src/boardComments.ts`, `src/commentModel.ts`: the board's threads on screen, the drafts this
  device keeps, which card is open and where each pin is drawn, and the pure parts they use.
- `src/commentsBoardPart.ts`: the part each open board keeps: it takes the threads from the snapshot
  and each patch (`loaded`, `patched`), places the pins as the camera or a dragged block moves
  (`moved`), starts a thread where the Comment tool is pressed (`pressed`) and asks the core which
  messages no other device holds yet (`unsyncedWatch.ts`).
- `src/commentShown.ts`: the open board's part, which the views read.
- `src/commentLayer.tsx`, `src/commentsPanel.tsx`, `src/commentBoardViews.tsx`: the pins and their
  cards on the board's surface (`boardLayers`), the Comments panel docked at the right
  (`boardPanels`) and the Comments button beside the people on the board (`presenceTrailing`).
- `src/commentHandlers.ts`: how the view commands run on the board's screen.

## What stays the core's

A board's threads are stored data: the protocol's shapes and edits (`comment`, `commentReply` and
the rest), the model's threads and read points, the board actor's checks of those edits and its
agent mentions, the MCP gateway's mention delivery and comments resource, `board.block.read`'s
threads, the Markdown and JSON Canvas exports (`notoriousComments`), the pins a picture of the board
paints when asked (`packages/app/src/picturePins.ts`), the import of a file's comments, the vault
and the drafts the core keeps for each board all stay in the core and work with the plugin off. So
does the board chrome's state of the comments: whether the pins show, whether resolved threads do
and whether the Comments panel is open are the board store's, read by the menus, the Comment tool
and a reload; the plugin's handlers set them through the store's own setters. The Comment tool on
the rail, the Add comment rows of the right-click menus and the selection toolbar, and the comment
switches of the board menu and the main menu stay in the shared menus, naming the plugin's commands,
and are shown only while the plugin is on. See plugins.md, "The comments plugin's seam".

The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/commentsWords.ts`), which its `PagePlugin`
hands the page, and `tests/commentsWords.test.ts` reads every one in the accented and mirrored
languages.
