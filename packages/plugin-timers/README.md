# @notorious/plugin-timers

The timers plugin (ADR-0240): a countdown everyone on a board sees, carried in the presence of the
person who started it, with a card at the top of the board, five `app.timer.*` commands (which are
also MCP tools) and a Timer submenu in the board menu's View. It is the first feature moved into a
package of its own (ADR-0364); its manifest is the `timers` row of `@notorious/plugins`, which names
this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/app/plugin` and `@notorious/app/page`, and React. No core package imports it; the app's
composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and the MCP gateway.
- `module.ts`: `TIMERS_PAGE`, everything the plugin hands the page.
- `src/timerCommands.ts`: the five commands and the input of `app.timer.start`.
- `src/boardTimer.ts`: the model: a timer as a page keeps it, its changes, what presence carries and
  the one timer a board shows.
- `src/boardTimerKeeper.ts`: one board's own timer and the ones heard, sent again each second.
- `src/timerBoardPart.ts`: the part each open board keeps, fed and read by the board.
- `src/timerShown.ts`: the timer the board on screen shows, which the card reads.
- `src/boardTimerCard.tsx` and `src/timerChime.ts`: the card and its chime.
- `src/timerHandlers.ts`: how the commands run on the board's screen.
- `src/timerMenu.ts`: the board menu's Timer submenu.
- `words.ts` (`./words`): the plugin's English, data only, which the app's second script carries
  (ADR-0401).
- `src/timerWords.ts`: its words part, typed by `words.ts`'s ids, which every file here says its
  words through and `TIMERS_PAGE` hands the page.

The wire shape of a timer in presence is the protocol's (`TIMER`, protocol 48).
`tests/timerWords.test.tsx` draws the card and the menu in the accented and mirrored languages
(`#plugin-words`), and the `Board/Timer` stories show the card in both.
