# @notorious/plugin-connectors

The connectors plugin: the lines that join blocks, their looks, labels and bends, and the commands
that make and change them. Its manifest is the `connectors` row of `@notorious/plugins`, which names
this package as its `codePackage`. It is moved by the checklist in `packages/plugins/README.md` in
three changes: its commands (ADR-0393), mind maps and relationship reads (ADR-0394), and the line's
editing view (ADR-0397).

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/core.ts` and `page.ts`) does.

## What is here

- `module.ts`: `CONNECTORS_PAGE`, everything the plugin hands the page, and its handlers.
- `commands.ts` (`@notorious/plugin-connectors/commands`): `CONNECTORS_COMMANDS` and the plans, data
  only, for the core, its MCP gateway and the board worker.
- `src/connectorEdits.ts`: the eleven board edits, `board.connector.add_many`,
  `board.block.connect_near`, `board.block.add_connected`, `board.connector.reconnect`,
  `board.connector.style`, `board.connector.look`, `board.connector.label`,
  `board.connector.insert_block`, `board.connector.waypoints.set`, `board.connector.float` and
  `board.connector.reverse`.
- `src/connectorViews.ts`: the read `board.connector.check`, and the view commands
  `app.connector.set_default`, `app.line.label` and `app.view.connector_preview_style` with their
  inputs.
- `src/connectorCommands.ts`: the list, in that order, and `ConnectorCommandName`, which the page's
  `ConnectorCommand` is proved equal to.
- `src/connectorHandlers.ts`: the view commands' handlers, over the board's port
  (`PluginPort.setDefaultLine`, `editLineLabel`, `setConnectorPreviewStyle`).
- `src/multiConnectPlans.ts`, `src/proximityPlans.ts`, `src/quickCreatePlan.ts`, `src/insertPlan.ts`
  and `src/floatPlans.ts`: the plans of connecting many to one, joining blocks brought close, a
  connected copy, a block put into a line and floating ends.
- `src/mindMapEdits.ts`, `src/mindMapPlans.ts`: `board.mindmap.child` and `board.mindmap.sibling`,
  Tab and Enter in a node, and their plans (ADR-0394).
- `src/relationshipReads.ts`, `src/flowPlans.ts`: `board.flow.read` and `board.graph.read`, and the
  flow read's answer.
- `src/linesView.ts`: `LINES_VIEW`, the line's editing view as `PagePlugin.lines` (ADR-0397), read
  by the page only while the plugin is on: `src/lineToolbar.ts` (the selected lines' toolbar
  sections) with `src/capIcons.ts` (each cap's, line type's and label direction's icon),
  `src/lineMenu.ts` (their right-click rows), `src/labelEdit.ts` (the label typed where it sits),
  `src/lineDrop.ts` (the picker a line dropped on the empty board opens, with `allDropKinds`) and
  `src/proximityConnect.ts` (the call that joins blocks brought close).
- `src/connectorsPage.ts`: the parts as the page takes them.

## What stays the core's

A connector is board data other features read whatever the switch, so these are not here:

- The connector's wire shapes and events (`@notorious/protocol`), the model's connectors with their
  anchors, waypoints, styles, labels and locks, and the routes (straight, elbowed, curved,
  avoiding).
- The line's drawing on the canvas, which draws every stored line whole with the plugin off: route,
  caps, dashes, labels and jumps, routed again as its blocks move. No placeholder is drawn for a
  line.
- `board.connector.add`, `board.connector.remove` and `board.connectors.remove`, which restoring a
  past version, discarding a thread, duplicating, importing, a starting point and removing a frame
  make with stored lines, the connection rules `board.connector.add` holds a line to
  (`connectionPlans.ts`), and `board.block.remove`'s `reconnect` (`reconnectPlans.ts`). The manifest
  owns the three edits, so the registry refuses them while the plugin is off.
- How a mind map and a relationship are read: `mapParent` and `mapChildren`, which the page's editor
  reads on Tab and Enter, and the graph read's query and answer with `blockReadRelationships`, which
  `board.block.read` asks with (ADR-0394).
- The canvas's gestures (the line tool, connection dots, dragging ends, bends and labels), which run
  in the scene's input under the connector budgets and only name the plugin's commands, refused by
  name while it is off; how the selected lines' style is read (`blocks/lineStyle.ts`), which the
  shared toolbar and style panel read; and which label opens and a label's drag
  (`editing/lineLabels.ts`) (ADR-0397).

Its tests: the handlers and page parts here (`tests/`), the line's editing view in the app's tests
through `#connectors-page` (`linesSwitch.test.ts` proves it follows the switch), the plans with a
real board in `apps/desktop/plugins/tests/`, and its commands through the board actor in
`apps/desktop/tests/`. The plugin's words are its own (ADR-0401): its English is `words.ts`
(`./words`), which the app's second script carries, said through its words part
(`src/connectorsWords.ts`), which its `PagePlugin` hands the page, and
`tests/connectorsWords.test.ts` reads every one in the accented and mirrored languages.
