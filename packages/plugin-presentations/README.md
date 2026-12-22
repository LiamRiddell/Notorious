# @notorious/plugin-presentations

The presentations plugin (a request, ADR-0396, ADR-0258): the board's frames presented as slides,
one fitted to the screen with nothing outside it drawn, a slide counter, a progress bar and Stop,
stepped with the arrow keys, Space, Page Down, Enter and a click, and left with Escape. Its manifest
is the `presentations` row of `@notorious/plugins`, which names this package as its `codePackage`
and depends on frames, so it cannot be on while frames are off.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/plugins`, `@notorious/commands`,
`@notorious/ui`, `@notorious/app/plugin`, `@notorious/app/page` and React, and the frames plugin
through its manifest's `dependsOn`, though it needs none of it. No core package imports it; the
app's composition (`apps/desktop/plugins/core.ts` and `page.ts`) does.

## What is here

- `module.ts`: `PRESENTATIONS_PAGE`, everything the plugin hands the page.
- `commands.ts` (`@notorious/plugin-presentations/commands`): `PRESENTATIONS_COMMANDS`, data only,
  for the core and its MCP gateway.
- `src/presentCommands.ts`: `app.view.present`, `app.present.next`, `.previous`, `.go_to` and
  `.leave`, with their inputs.
- `src/presentHandlers.ts`: how each runs on the board's screen, through the board's part.
- `src/presentBoardPart.ts`: the part of each open board: its `Presenter`, the keys it takes while
  presenting (`screenKey`), a link to a slide (`follows`), the slides read again when the frames
  change (`framesChanged`) and the end of a presentation when the plugin is turned off (`off`).
- `src/presenter.ts`: one presentation's state and steps over the board part's host.
- `src/presentation.ts`: the pure parts: the slides, a slide's camera and hole, the slide that stays
  when frames change, the progress, a click and a key.
- `src/slideShown.ts`: the slide on screen, which the layer reads; the board store keeps only
  whether the board is presented.
- `src/presentLayer.tsx`: the layer drawn in place of the board's chrome (`presentingViews`).
- `src/presentButton.tsx` and `src/slideCount.ts`: the Present button in the people island
  (`presenceTrailing`, ADR-0462), drawn only while the open board has a frame to present; the
  board's part keeps the count of slides as the frames change.

## What stays the core's

- The order of frames (`frameRows` in `packages/app/src/framesList.ts`), which the Frames panel and
  Duplicate's Alt with an arrow read too; the part reads it through `BoardPartHost.frames`.
- Whether the board is presented (`presenting` in the board store), which the board screen and the
  title bar read to hide their chrome.
- The linked block under a click (`packages/app/src/linkedAt.ts`), which reads the scene.
- The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
  second script carries, said through its words part (`src/presentationsWords.ts`), which its
  `PagePlugin` hands the page, and `tests/presentationsWords.test.ts` reads every one in the
  accented and mirrored languages.

A presentation writes nothing of its own: its slides are the board's frames, which every export
already writes.
