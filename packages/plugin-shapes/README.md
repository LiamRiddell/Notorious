# @notorious/plugin-shapes

The shapes plugin (ADR-0082): a block drawn as one of the outline library's outlines (the reference
whiteboard's basic and flowchart shapes, UML, network, BPMN and wireframe shapes, ADR-0241) with
text inside it, placed with the rail's Shapes tool (S) and switched to another outline from its
toolbar. It is the second plugin that owns a block kind, moved by the block-kind pattern the stamps
plugin set (ADR-0364 addendum, ADR-0368); its manifest is the `shapes` row of `@notorious/plugins`,
which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page`, `@notorious/app/noteEditor` and `@notorious/app/fieldEditor` (from the
editor, loaded on first use only), and React. No core package imports it; the app's composition
(`apps/desktop/plugins/core.ts`, `page.ts` and `model.ts`) does.

## What is here

- `module.ts`: `SHAPES_PAGE`, everything the plugin hands the page, and `SHAPE_KIND`, its one
  `BlockKindPart`.
- `commands.ts` (`@notorious/plugin-shapes/commands`): `SHAPES_COMMANDS`, the plugin's
  `board.shape.switch`, with its plan, and `board.shape.list`, its outlines named in English from
  the plugin's words, for the core, its MCP gateway and the board worker.
- `model.ts` (`@notorious/plugin-shapes/model`): `SHAPES_MODEL`, the plugin's model part, with the
  shape's definition, outline reading and label, for every process that reads a board (ADR-0368).
- `src/shapeDefinition.ts`: the shape's definition (`SHAPE`), its style and its Markdown, CSV and
  JSON Canvas writers.
- `src/shapesModel.ts`: `SHAPES_MODEL`, data and pure functions with no I/O.
- `src/shapesCommands.ts`, `src/shapePlans.ts`: `board.shape.switch` and how it plans against the
  board (`PlanBoard`).
- `src/shapeList.ts`: `board.shape.list` (`board_shape_list`), the outlines offered now with their
  names, categories and keywords, the nine while the shape library is held (ADR-0421).
- `src/shapeCatalog.ts`: each outline's category, keywords and name message, data only, read by the
  page and the core alike; `src/shapeEnglishNames.ts` says the names in English for the core.
- `src/shapeMenu.ts`: the shape's own menu rows, Edit, Change shape and Reset size.
- `src/shapeOutlineSwap.ts`: the card's cross fade from the old outline to the new.
- `src/shapeDrawing.ts`: how the canvas draws a shape, its outline, border and fitted text
  (`shapeFit`), far out and near, and what a press on it hits.
- `src/shapeFitted.ts`: the shape's text fitted with the page's typefaces, for the card and editor.
- `src/shapeView.ts`: the shape's view: its add tool, card, editing, toolbar and instance.
- `src/shapeCard.tsx`: the card close up, the same outline the canvas draws, as SVG.
- `src/shapeEditor.tsx`: the editor, loaded on the first edit, drawn in the card's frame.
- `src/shapeToolChoices.ts`: the Shapes flyout's choices and the shape library's categories.
- `src/shapeToolbar.ts`: the toolbar's shape type and the shape's toolbar.
- `src/shapeOutlineIcons.ts`: each outline's icon, drawn from the outline itself.
- `src/shapesPage.ts`: the parts as the page takes them.

## What stays the core's

A stored shape is read by every process whatever the switch, so its wire shape is not here: the
outline names (`SHAPE_TYPES`) and the style fields are the protocol's. The outlines themselves
(`shapeOutline`, `outlineOf`, the outline library) stay the model's, because a connector attaches to
a shape's outline and a sticky draws one; the connectors plugin has not moved, and reads them
through `@notorious/model/blocks`. The shape's definition and writers are this package's and reach
every process through the app's list of model parts (`apps/desktop/plugins/model.ts`), so a process
composed without this package keeps a stored shape byte for byte as a kind it does not know. The
board schema step that brought shapes in is the core chain's. The plugin's words are its own
(ADR-0401): its English is `words.ts` (`./words`), which the app's second script carries, said
through its words part (`src/shapesWords.ts`), which its `PagePlugin` hands the page, and
`tests/shapesWords.test.ts` reads every one in the accented and mirrored languages.
