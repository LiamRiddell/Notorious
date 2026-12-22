# @notorious/commands

The command registry: every action in Notorious by a namespaced name such as `board.block.move`,
with an input schema, and the edits that undo a board edit. The app's buttons, shortcuts and palette
and the MCP gateway's tools are all generated from it.

May depend on: `@notorious/protocol`, `@notorious/model` (see engineering.md).

## What is here

- `src/schema.ts`: a small schema library that reads untrusted input and writes JSON Schema.
- `src/registry.ts`: the six kinds of command (edit, request, vault, app, window, view) and the
  registry, which refuses a key that means two things in one scope.
- `src/keyBindings.ts`: the keys a command declares: chords written as on Windows, their scopes, and
  the checks (one key, never Ctrl with Alt, one meaning per scope).
- `src/boardCommandTable.ts`: the board edit commands, declared in `boardBlockCommands.ts`,
  `boardStyleCommands.ts`, `boardSceneCommands.ts` and `boardTextCommands.ts` from the fields and
  helpers in `boardCommandInputs.ts`.
- `src/requestCommands.ts`: reads, locks, undo and redo (with their keys), and the window commands.
- `src/vaultCommands.ts`: the vault and app commands, the device preferences among them.
- `src/viewCommandTable.ts`: the view commands the window runs on its own screen (the tool, the
  view, the selection, the menu), with their keys (ADR-0051), declared in `viewToolCommands.ts`,
  `viewTextCommands.ts`, `viewRegionCommands.ts`, `viewLinkCommands.ts` and
  `viewNavigationCommands.ts` from the inputs in `viewCommandInputs.ts`.
- `src/inverse.ts`: the edits that undo an edit, read from the board before it is applied.

How commands, undo and the gateway fit together is in mcp.md; the tool list is generated into
[mcp-tools.md](../../docs/reference/mcp-tools.md) by `deno task mcp:reference`.
