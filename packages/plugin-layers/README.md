# @notorious/plugin-layers

The layers plugin (ADR-0134): a board's blocks sit on named layers stacked one over another, which a
person or an agent adds, renames, restacks, hides, locks and removes, and puts blocks on. For an
agent, `board.layer.add`, `.rename`, `.arrange`, `.set_hidden`, `.set_locked` and `.remove` change a
board's layers and `board.block.move_to_layer` puts blocks on one; for a person, the Layers panel
docked at the right of the board (`app.layers.toggle`), the active layer their new blocks go on
(`app.layers.set_active`) and Move to layer on the selection (`app.selection.move_to_layer`). It is
the twelfth feature moved into a package of its own (ADR-0364, ADR-0377); its manifest is the
`layers` row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands and the edits' plans alone, data only, for the core, its MCP gateway
  and the board worker.
- `module.ts`: `LAYERS_PAGE`, everything the plugin hands the page.
- `src/layerCommands.ts`: the seven edits and the three view commands, with their inputs.
- `src/layerPlans.ts`: how the edits plan against a board, naming layers by name.
- `src/layerHandlers.ts`: how the view commands run on the board's screen, through `PluginPort`.
- `src/layersPanel.tsx`: the Layers panel, docked through the page's `boardPanels`.
- `src/layerDrop.ts`: where a row dragged in the panel lands.
- `src/layersPage.ts`: the page parts.
- `stories/layers.stories.tsx`: `Board/Layers`, the layers on the canvas and the panel by hand.

## What stays the core's

The layers a board stores: their wire shapes in the protocol, the model's list, history and export,
the board actor's locked layer rule and raw edits, the replay, a thread's discard and the scene's
drawing, hiding and locking by layer, so with the plugin off a board with layers loads, saves, draws
and exports as before. A block added on a layer by name (`board.block.add`, `namedLayer` and
`onNamedLayer` in `@notorious/commands`). The board store's layers, active layer and whether the
panel is open, which the right edge docks one panel at a time and the kept view reopens after a
reload; the board controller's active layer and Move to layer, which the handlers reach through
`PluginPort`. The rows that run the plugin's commands (View, Layers in the main menu and the title
bar's board menu; Arrange, Move to layer in the selection menu), shown only while the plugin is on.
See plugins.md, "The layers plugin's seam".

The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/layersWords.ts`), which its `PagePlugin`
hands the page, and `tests/layersWords.test.ts` reads every one in the accented and mirrored
languages.
