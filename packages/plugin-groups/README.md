# @notorious/plugin-groups

The groups plugin (ADR-0126): blocks gathered so they select, move, resize and stack as one, made
with Ctrl+G or Group and taken apart with Ctrl+Shift+G or Ungroup. It owns the `group` kind, moved
by the block-kind steps of the checklist in `packages/plugins/README.md` (ADR-0392); its manifest is
the `groups` row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/core.ts` and `page.ts`) does.

## What is here

- `module.ts`: `GROUPS_PAGE`, everything the plugin hands the page, `GROUP_KIND`, its one
  `BlockKindPart`, and its handlers.
- `commands.ts` (`@notorious/plugin-groups/commands`): `GROUPS_COMMANDS` and the plans, data only,
  for the core, its MCP gateway and the board worker.
- `src/groupCommands.ts`: `board.block.group` and `board.block.ungroup`, and the view commands
  `app.selection.group` (Ctrl+G) and `app.selection.ungroup` (Ctrl+Shift+G).
- `src/groupPlans.ts`: grouping blocks that share a parent into one run of the stacking order, and
  ungrouping one level.
- `src/groupHandlers.ts`: Group and Ungroup on the selection, over the board's port
  (`PluginPort.drawn`, `editing`, `select`, `selectionEdits`, `unwrapSelection`).
- `src/groupSelection.ts`: what Group and Ungroup do with the selection: say why the board would
  refuse, run one call, select the group or what it held, or unwrap frames selected alone.
- `src/groupDrawing.ts`: how the canvas draws a group: nothing, never hit.
- `src/groupView.ts`: the group's view: no tool, nothing to edit, its toolbar with Ungroup.
- `src/groupCard.tsx`: the card, which draws nothing.
- `src/groupsPage.ts`: the parts as the page takes them.

## What stays the core's

A group's membership is board data that other features read whatever the switch, so it is not here:

- The group's definition (`GROUP` in `packages/model/src/blocks/group.ts`), with its JSON Canvas
  writer and reader and `MAX_GROUP_MEMBERS` and `MAX_GROUP_DEPTH`: the model, the collaboration
  server and the import read it in every process. The plugin hands the model no part.
- Membership: a block's `parent`, fitting a group to its members after every change and dissolving
  one left with fewer than two (`groupFits` in the model), and the depth limit.
- A move, a resize or an arrange of a group reaching its members (`planMove`, `planResize`,
  `withMembers` in `@notorious/commands`), and selecting a group from a click on a member, stepping
  in and out of it and copying it with its members, which the canvas and the page keep.
- Why a selection cannot be grouped (`groupRefusal` in `packages/app/src/groupRefusal.ts`), which
  the shared selection menu dims its Group row with; the menu's Group and Ungroup rows and the
  shared toolbar's Group section, which follow the switch by the commands they name.
- The JSON Canvas import, which groups what it read with `board.block.group`.

With the plugin off, a stored group loads, saves, merges and exports byte for byte, shows as the
read-only placeholder, and its members keep their membership and move with it as before. The plugin
has no words of its own (ADR-0401): Group and Ungroup (`bar.group`, `bar.ungroup`) are the core's
shared rows' words too, so they stay the app's, and `PLUGIN_SLICE_OWNERS` names `src/groupView.ts`,
which says them.
