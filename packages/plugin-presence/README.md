# @notorious/plugin-presence

The presence plugin (ADR-0362, ADR-0373): following another person's view and the way back after the
person's own move, bringing people to the person's view and being brought, the cursor chat and
floating emoji, with ten `app.view.*` commands (which are also MCP tools) and rows in the people
bar's menus. Its manifest is the `presence` row of `@notorious/plugins`, which names this package as
its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/app/plugin`, `@notorious/app/page` and `@notorious/canvas/plugin`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and the MCP gateway.
- `module.ts`: `PRESENCE_PAGE`, everything the plugin hands the page.
- `src/presenceCommands.ts`: the ten view commands, their inputs and keys.
- `src/presenceBoardPart.ts`: the part each open board keeps: it follows, brings, chats and floats,
  moving the board's camera through its host and adding `bring`, `follows`, `chat` and `floating` to
  the person's presence.
- `src/viewFollower.ts`, `src/viewFollowing.ts`, `src/summonWatcher.ts`, `src/bringing.ts`: the
  follower, where a leader's view is, hearing a summons, and the bring's rules and words.
- `src/cursorChat.ts`, `src/presenceChat.ts`: the chat's sender and watch, and one board's chat.
- `src/floatingEmoji.ts`, `src/presenceFloats.ts`: the emoji's sender and watcher, and one board's.
- `src/presenceShown.ts`: what the board on screen shows, which the views read.
- `src/followFrame.tsx`, `src/chatBox.tsx`, `src/floatingEmojiLayer.tsx`: the frames and pills, the
  chat box, and the emoji layer and picker.
- `src/presenceHandlers.ts`: how the commands run on the board's screen.
- `src/presencePeople.ts`: the people bar's Follow and Bring rows.

What stays the core's: the presence wire and the board actor's rules for it, the cursors, the people
bar and the edge chips, an agent's `board.presence.summon` and `board.presence.release`, and
reactions (`board.block.react`, their pills and the toolbar's reaction section), as ADR-0373 says.
The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/presenceWords.ts`), which its `PagePlugin`
hands the page, and `tests/presencePluginWords.test.ts` reads every one in the accented and mirrored
languages.
