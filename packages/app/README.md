# @notorious/app

The desktop UI, composed from the packages below it: the welcome screen, the vault's home, and a
board with its floating chrome, keyboard shortcuts and right-click menus. It runs in the page and
reaches the core only through the bridge (`src/bridge.ts`, ADR-0016).

May depend on: `@notorious/protocol`, `@notorious/model/blocks`, `@notorious/commands`,
`@notorious/canvas`, `@notorious/ui` (see engineering.md).

## What is here

- `page.ts` (`@notorious/app/page`): `startPage`, which the app's page entry
  (`apps/desktop/plugins/pageEntry.ts`) calls with the plugin packages it composes, and
  `composePage`.
- `plugin.ts` (`@notorious/app/plugin`): the interface a plugin package builds on (ADR-0364): what
  it hands the page (`PagePlugin`), the board's port, presence and insets, and the catalog's words.
- `src/plugins/`: the page's side of the composition: the plugins' board parts, board views and
  board menu rows, each shown while its plugin is on.
- `src/app/app.tsx`, `src/welcome.tsx`, `src/vaultHome/vaultHome.tsx`,
  `src/boardScreen/boardScreen.tsx`: the screens.
- `src/boardController.ts`: one open board: the scene fed by the core's patches, and every gesture
  turned into registered commands.
- `src/edits.ts`: the commands each thing a person does becomes, as pure functions.
- `src/keyboard/`: the shortcut dispatcher (ADR-0051): the key map built from the keys the
  registered commands and the tool rail's slots declare, the layout rules for a key press, the key
  scopes and the Escape order.
- `src/pageCommands/pageCommands.ts`: runs a registered command from the page (a key, a rail press,
  a view row) on the board's screen.
- `src/toolSlots.ts` and `src/toolRail.tsx`: the tool rail's slots in the reference whiteboard's
  order, its flyouts, and Undo and Redo under it.
- `src/blocks/`: one view per kind of block (`note/`, `sticky/`, `frame/`: its card, its editing,
  its tool and its instance), the contract they meet (`shared/`), the table that joins them
  (`registry.ts`), the kind instances of the selection and the selection's menu.
- `src/editing/`: the one editing lifecycle every kind edits through where it sits (the edit
  controller, the typing sent to the board as it happens, the undo order across fields, the requests
  each way into an edit makes), wired over the scene by `composeBoardEditing.ts`.
- `css.ts`: the app's style sheet alone, for the core to put in the page.

`deno task page:dev` runs the app in a browser tab against the real core.
