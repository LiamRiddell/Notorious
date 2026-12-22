# @notorious/plugin-solve

Solve in notes, the page's side (a request, ADR-0381): the colors Solve gives a note's expressions
at rest and while it is edited, each line's result beside it while the note is edited (the answer
column), and the Help guide (`solve.help.open`). The words offered as a word is typed are held back
for the alpha (`solve.suggestions`, ADR-0421). The page is plugins.md, "The Solve plugin's seam".

May depend on: `common`, `validation`, `protocol`, `plugins`, `commands`, `app` (its `plugin` entry,
and its `noteEditor` entry from `src/noteEditing.ts` only, which is loaded with the note's editor).
The app's composition (`apps/desktop/plugins/page.ts`) hands `SOLVE_PAGE` to the page; nothing else
names it.

## What is here

- `module.ts`: `SOLVE_PAGE`, the plugin's page parts, and `SOLVE_COMMANDS`: the Help guide's
  `solve.help.open` once `SOLVE_DOCUMENTATION_URL` is set, and none before. It is a view command, so
  it is never an MCP tool (ADR-0051), and Solve owns no key.
- `commands.ts`: the commands entry the core's composition imports, data only.
- `src/solveHelp.ts`: `SOLVE_DOCUMENTATION_URL` (owner supplied, null until the site exists), the
  https check `documentationAddress`, and the Help command.
- `src/solvePage.ts`: the page parts, its `note` part and the Help command's handler, which opens
  the checked address through the port's `openAddress`.
- `src/solveNotes.ts`: `SOLVE_NOTES` (`NotePart`): the store of each board's notes at rest, the
  lines of a card it asks about, the `solve.tokens` call, and the editor part's loader.
- `src/restingParts.ts`: `RestingParts`, Solve's parts of the notes at rest on one board, asked
  about a short while later and in one question per note (ADR-0164).
- `src/solveTokens.ts`: Solve's categories as the kit's colors, the book of parts by line text and
  an answer kept (ADR-0162).
- `src/noteEditing.ts`: the part of the note's editor, loaded with the editor: `LiveResults`, the
  `ResultWidget` at a line's end, the lines on screen still to ask about, and `SOLVE_NOTE_EDITOR`,
  which hands the word list (the second script's `noteSuggestions`) its `solve.suggest` call only
  while the held feature `solve.suggestions` is open, so in the alpha typing is plain text editing.

## What stays the core's

Working a note out (`@notorious/solve-engine`, its pool and workers, the exchange rates and the gate
that follows the switch, `packages/core/src/solvePlugin.ts`), the note itself (its text, Markdown,
rows, Total, looks and bullets), the kit's colors, the results on the board's topic and the word
list in the second script. With the plugin off a note's card and editor draw the kit's colors and
ask the core nothing, and a note's stored text is the same with Solve on or off.

## Tests and stories

`tests/` covers the colors, the store, the editor part and the page part with ordinary, boundary and
hostile input; the note's stories (`Blocks/Editing`: results, Solve's colors, words while typing,
the Total) draw through the composed plugin in the Storybook harness, which answers its calls with a
stand-in (`storybook/harness/fakeBoardCall.ts`).
