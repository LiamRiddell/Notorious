# @notorious/plugin-voting

The voting plugin (ADR-0243): a dot vote on a board, held by the board's actor, each person seeing
only their own dots until it ends, with a bar at the top of the board, a badge on each block that
holds a dot or a count, five `board.vote.*` commands (which are also MCP tools) and a Dot vote
submenu in the main menu's Edit. It is the second feature moved into a package of its own (ADR-0364,
ADR-0370); its manifest is the `voting` row of `@notorious/plugins`, which names this package as its
`codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/app/plugin` and `@notorious/app/page`, and React. No core package imports it; the app's
composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and the MCP gateway.
- `module.ts`: `VOTING_PAGE`, everything the plugin hands the page.
- `src/voteCommands.ts`: the five commands, their inputs and defaults, and the request each asks for
  by name (`voteRequestOf`).
- `src/boardVotes.ts`: the model: the person's side of the vote, the badges and the step a request
  becomes.
- `src/votingBoardPart.ts`: the part each open board keeps, told of the vote by the board's
  snapshot, its `board.votes` events and its patches, and sending each step to the core as
  `board.vote`.
- `src/voteShown.ts`: the vote the board on screen shows, which the bar and the badges read.
- `src/voteLayer.tsx`: the bar and the badges.
- `src/voteHandlers.ts`: how the commands run on the board's screen.
- `src/voteMenu.ts`: the main menu's Dot vote submenu.

What stays in the core: the vote's rules and its state, held by the board's actor
(`packages/collaboration-server/src/voteTable.ts`, `voteActions.ts`), the wire shapes of a step, a
vote and a count (`VOTE_STEP`, `VOTE_STATE`, `BOARD_VOTES`, the `votes` field of a block, in
`@notorious/protocol`), the Core API's `board.vote` and the `votes` count a block keeps in the vault
format. The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the
app's second script carries, said through its words part (`src/votingWords.ts`), which its
`PagePlugin` hands the page, and `tests/votingWords.test.ts` reads every one in the accented and
mirrored languages.
