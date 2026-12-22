# Add a command

Every action in Notorious is a command in one registry. The toolbar, the keyboard shortcuts, the command
palette and the MCP tools an agent sees are all generated from it, so a command you add is available to a
person and to an agent the moment it exists. That is a rule of the project: nothing is UI-only.

A command has a namespaced name such as `board.block.rename`, a title, a description, an input schema and,
for a command that edits a board, a **plan**: a function from the input and the board as it stands to the
board operations that make the change. Its MCP tool has the same name with underscores:
`board_block_rename`. This page adds a command from end to end, using `board.block.rename` as the
worked example, since it is the smallest edit command in the registry.

## Choose the kind

| Kind | Who runs it | Example |
| --- | --- | --- |
| `edit` | The board actor, which plans it on the board and works out its undo | `board.block.move` |
| `request` | Becomes one collaboration request: a read, a lock, an undo | `board.block.read` |
| `vault` | The core, on the vault's tree of projects and boards | `vault.board.create` |
| `app` | The core, on the app itself; agents are not offered it | `app.vault.open` |
| `window` | The desktop shell | `app.window.minimize` |
| `view` | The window, on its own screen; agents are not offered it | `app.tool.set` |
| `selection` | The person's own selection; changes no board data | `board.selection.set` |

Most new commands are `edit` commands. The kinds are defined in `packages/commands/src/registry.ts`. Names
are lower case words joined by dots (`board.block.rename`), at most 64 characters, and a name's first part
says its surface: `board.`, `vault.` or `app.`.

## 1. Declare it

An edit command is built with `edit(name, title, description, input, plan)`. Here is the whole of
`board.block.rename`, in `packages/commands/src/boardBlockCommands.ts`:

```ts
edit(
  "board.block.rename",
  "Rename a block",
  "Sets a block's title.",
  object({ id: FIELDS.block, title: FIELDS.title }),
  (input) => [{ action: "title", id: input.id, title: input.title }],
),
```

- **The title and description** are what a person sees in the palette and what an agent's model reads to
  choose the tool, so write them for both. Say what the command refuses and why, by the refusal's code.
  Describe what Notorious does in its own words: no other product's name goes in a command.
- **The input** is a schema from `@notorious/commands` (`object`, `text`, `number`, `list`, `oneOf`,
  `optional`, `boolean` and the rest), built on `@notorious/validation`. One schema does two jobs: it reads
  an untrusted value into a typed one, refusing anything else by the path of the field at fault, and it writes
  the JSON Schema an MCP client shows its model. A field that is not described is refused, so a typo or an
  injected `__proto__` never reaches your plan. Reuse the shared fields in
  `packages/commands/src/boardCommandInputs.ts` (`FIELDS.block`, `FIELDS.title`, `FIELDS.coordinate`) so the
  same limits apply everywhere, and give every number a minimum and a maximum and every text a length.
- **The plan** reads the board and returns `BoardOperation[]`, the operations the protocol knows
  (`packages/protocol/src`): `move`, `resize`, `title` and the rest. It never changes the board itself. A
  plan that has nothing to do returns an empty list; a plan that must refuse throws a typed error with a
  registered code, never a plain `Error`.
- **Keys.** To give a command a keyboard shortcut, add `keys: [{ keys: "Ctrl+Alt+T", when: "board" }]` as
  the timers plugin's `app.timer.setup` does. The registry refuses two commands on one key in one scope.
- **Boards it names.** A command whose input names another board (as `board.link.retarget` does) passes a last
  argument to `edit` that returns those board ids, so an agent limited to some boards is refused outside
  them.

Add the command to the list that holds its neighbors, here `EDIT_BLOCK_COMMANDS`. The lists are joined in
`packages/commands/src/boardCommandTable.ts`, and nothing else needs to know the command exists.

A command that belongs to one plugin is declared in that plugin's package instead, and handed to the
registry as a `CommandPlugin`: the worked example is `packages/plugin-timers/src/timerCommands.ts`, which
declares seven `view` commands and ends with

```ts
export const TIMERS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "timers",
  commands: TIMER_COMMANDS,
});
```

The plugin's manifest names the prefix its commands share (`pluginCommands([], ["app.timer."])` in
`packages/plugin-timers/model.ts`), and `apps/desktop/plugins/core.ts` lists the package once. See
[add-a-plugin.md](add-a-plugin.md).

## 2. Undo comes free

A command never writes its own inverse. The board actor works out each operation's inverse just before it
applies it, from the board as it is, so a move remembers where the block was and a rename remembers the old
title. For `board.block.rename` that is the `title` case of `packages/commands/src/inverse.ts`:

```ts
case "title":
  return [{ action: "title", id, title: block.title }];
```

A new command that is built from existing operations is undoable the day it is written. Undo is per writer
and per board, and never takes away someone else's change. If your command needs a new kind of operation,
that is a protocol change: add the operation in `packages/protocol`, apply it in `packages/model`, write its
inverse in `inverse.ts`, and expect a format version and a migration (see
[add-a-plugin.md](add-a-plugin.md), "When the format changes").

## 3. Call it from the interface

The page runs a command by name with its input, for example in `packages/app/src/edits.ts`:

```ts
{ command: "board.block.rename", input: { id, title: after } }
```

A gate fails the build if a UI action dispatches something that is not a registered command, so there is no
way to add a feature the registry does not know about. A toolbar button, a menu row or a shortcut names the
command; it does not call anything else.

## 4. Test it

Every command ships tests, in the same change, for the ordinary case and the hostile ones.

- **The registry's own check.** `packages/commands/tests/commands.test.ts` holds a table, `GOOD_INPUT`, with
  a valid input for every edit command. A test reads each input through the command's schema, plans it on a
  small board and checks the operations are ones the protocol accepts. A new edit command without an entry
  there fails ("an input for each edit"). For rename:
  `"board.block.rename": { id: "n1", title: "Trip" }`.
- **Unit tests of the plan.** Plan on a real `Board` (from `@notorious/model`) and assert the exact
  operations, then apply them and assert the board, then apply the undo and assert the board is as it was.
  For a plugin's command, put these in the plugin's `tests/`.
- **Adversarial tests.** Use the shared kit, imported as `#test-kit` (`tools/adversarial.ts`). A command's
  input faces text edges (`TEXT_EDGES`: empty, huge, look-alike and invisible characters), ids that are not
  plain ids, prototype words (`PROTOTYPE_WORDS`: `__proto__`, `constructor`) as field names and values, and
  numbers at and past every limit (`VALUE_EDGES`). Each must be right or refused by name, and
  `expectPrototypeUntouched` proves the hostile ones left `Object.prototype` alone. See
  `packages/commands/tests/commands.test.ts`, "hostile: ids that are not plain ids, and prototype words as
  fields", and `packages/plugin-timers/tests/timerCommands.test.ts` for a plugin's.
- **Paths people take.** An undo in the middle of the change, the block deleted by someone else before your
  plan runs, an agent holding a lock on the block. Add the ones your command can meet.
- **Where it is listed.** Tests that list every command name, such as `packages/core/tests/defaultBuild.test.ts`,
  need the new name. Run the suite for the package you touched and then `deno task test` to find them.

Run `deno task test packages/commands` as you go. [commands.md](commands.md) lists every way to run tests.

## 5. Regenerate the references

Two documents are written from the registry, and a test fails when the checked-in copy is stale:

```sh
deno task mcp:reference         # docs/reference/mcp-tools.md: every command as an MCP tool, with its fields
deno task code-mode:reference   # docs/reference/code-mode-api.md: the API a Code Mode script sees
```

Open `docs/reference/mcp-tools.md` and find your command (`board_block_rename`). Read it as an agent's model
would: the title, the description and each field's text should make the tool usable without any other
document. If your change touched a Core API schema in `packages/protocol`, run `deno task core:reference` too.

## 6. Document and describe

- A change a release note should mention adds a changeset file in `.changeset/`
  ([.changeset/README.md](../../.changeset/README.md)).
- If the command is something a person does, and the feature is described for users under `docs/features/`,
  update that page.
- In the pull request, say what the command does and what tests cover it. The pull request template asks.

## Checklist

- The command is declared with a title, a description and a bounded input schema.
- Its plan is built from existing operations, or the new operation has its inverse.
- A `GOOD_INPUT` entry, unit tests, adversarial tests and undo tests exist.
- `deno task mcp:reference` and `deno task code-mode:reference` were run and the output committed.
- `deno task verify` passes, and a changeset is added.
