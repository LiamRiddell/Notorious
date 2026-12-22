# Add a plugin or a block kind

A plugin is one feature a person can switch on or off: stickies, shapes, comments, timers, sync. Each one
is a manifest in a table the core owns and a package under `packages/plugin-<name>/` that holds its code.
A plugin that owns a **block kind** (a new thing you can put on a board, such as a sticky) is the same
thing with a few more parts. Only first-party plugins exist: nothing loads code by name, path or address,
so a plugin needs no new Deno permission and gives the window no new privilege.

This page follows `packages/plugin-timers` as the template, since it is small and complete: a manifest,
commands, a model entry, words, a page part, tests and stories. For a plugin that owns a block kind, read
`packages/plugin-stickies` beside it. Read each package's `README.md` and the code's TSDoc as you go, and
see [architecture-tour.md](architecture-tour.md) for where plugins sit.

## The rules a plugin keeps

- **The core never imports a plugin.** The app composes every plugin in one folder, `apps/desktop/plugins/`,
  the only place a plugin package is named.
- **A plugin imports only the interfaces the core owns**, and another plugin only through its manifest's
  `dependsOn`. The list is in `tools/boundaries.ts`: `common`, `validation`, `protocol`, `plugins`,
  `commands`, `ui`, `i18n`, `model/blocks`, `model/fragment`, `model/plugin`, `app/plugin`, `app/page`,
  `app/noteEditor`, `app/fieldEditor`, `canvas/plugin`, and React. `deno task boundaries` refuses the rest.
- **Commands and model are data only.** `commands.ts` and `model.ts` load in the core, the workers and the
  page, so they import no React and no page code.
- **Everything is a registered command** ([add-a-command.md](add-a-command.md)), so every part of the plugin
  that a person can do, an agent can do.
- **Switching it off hides it and loses nothing.** Data a plugin wrote stays in the vault, drawn, exported
  and synced as it was, and is read by the core whatever the switch says.

## 1. The manifest

In `packages/plugins/src/pluginTable.ts`:

1. Add the plugin's id to `PLUGIN_IDS` (camel case, never reused: it is kept on devices and in the
   `NOTORIOUS_PLUGINS` environment value).
2. Add its row to the table:

```ts
timers: { group: "together", dependsOn: ["presence"], codePackage: "@notorious/plugin-timers" },
```

`group` is where Labs lists it (`core`, `blocks`, `board`, `together`, `intelligence`, `data`). `dependsOn`
names the plugins it needs on; it is off while one of them is off. `codePackage` names its package, which
`tools/boundaries.ts` reads to know which plugin a package is. Add `unreleased: true` to hold a new plugin
back until its own release: it is then off whatever the choices say, missing from Labs, and refused by
`app.plugin.set`, unless a developer's run opens it. Build a new plugin unreleased, and release it when
it is good.

3. Give it a name and a line in Labs: add `settings.labs.<id>.title` and `settings.labs.<id>.description`
   to the message catalog and the row in `packages/app/src/labsPlugins.ts`.
4. Add the id to the lists the default build tests hold (`packages/app/tests/defaultBuild.test.ts` and
   `packages/core/tests/defaultBuild.test.ts`). A test that lists every plugin tells you where you missed.

## 2. The package

```
packages/plugin-timers/
  deno.json          name, version, exports ".", "./commands", "./words", "./model"
  README.md          what is here, what it may depend on
  module.ts          the page's entry: exports TIMERS_PAGE and TIMERS_COMMANDS
  commands.ts        the commands alone, data only, for the core and the MCP gateway
  model.ts           the model entry, data only: its release, data version, commands, kinds
  words.ts           the plugin's English, data only
  src/               the code: commands, model, board part, card, handlers, menu, page part
  tests/             unit and adversarial tests
  stories/           Storybook stories, in both themes
```

`deno.json` names the package `@notorious/plugin-<name>`, sets `version` to the app's current version (a test
holds the `release` in `model.ts` equal to it), lists the four exports, and gives the compiler the `dom`
libraries if the plugin draws anything. Add the folder to the `workspace` list in the root `deno.json`, then
run `deno install`.

## 3. Commands

Declare the plugin's commands in `src/<name>Commands.ts` as `ViewCommand`s (the window runs them on its own
screen), `EditCommand`s (planned on the board) or others, and hand them to the registry as a `CommandPlugin`:

```ts
export const TIMERS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "timers",
  commands: TIMER_COMMANDS,
});
```

`commands.ts` re-exports that, and nothing else heavy. A plugin's commands share a prefix (`app.timer.`,
`board.sticky.`), which the model entry declares so the registry refuses a name another plugin owns. The full
walk through a command is [add-a-command.md](add-a-command.md).

## 4. The model entry

`model.ts` declares what every process that reads a board needs to know about the plugin:

```ts
export const TIMERS_MODEL: ModelPart = Object.freeze({
  plugin: "timers",
  release: "0.35.2",           // the package's version in deno.json
  version: 1,                  // the version of the data the plugin writes, from 1
  blockKinds: Object.freeze([]),            // block kinds it owns
  commands: pluginCommands([], ["app.timer."]),   // command names and prefixes it owns
  kinds: Object.freeze([]),                 // those kinds' definitions
  migrations: Object.freeze([]),            // its own data migration steps
});
```

Joining refuses a declaration by name when its plugin has no package, a kind or a command belongs to
another plugin, a step starts from a version the data never reaches, or the release or data version is older
than the one a device last ran. A refusal is logged and the plugin's kinds stay unknown to that process;
nothing throws.

## 5. Words

Everything a person reads comes from a catalog, never from a string in a component (`deno task i18n` and the
style check refuse a new literal). A plugin's English is `words.ts`, a `PluginWordsSlice`: its id and its
messages by id. The plugin's code imports it as a type and makes its words part with `pluginWords` from
`@notorious/app/plugin`, which gives `translate`, `useTranslate` and `worded`, typed by the slice's ids, so
a misspelt id does not compile. Messages use a small ICU subset, such as
`{n, plural, one {# minute} other {# minutes}}`. The plugin lists its slice in
`apps/desktop/plugins/words.ts`, which only the app's second script imports, so the English never reaches
the first script.

## 6. The page part

`src/<name>Page.ts` hands the page everything the plugin draws and handles, as one `PagePlugin`:

```ts
export const TIMERS_PAGE: PagePlugin = Object.freeze({
  plugin: "timers",
  commands: TIMERS_COMMANDS,   // so the palette and shortcuts know them
  handlers: TIMER_HANDLERS,    // how each view command runs on the screen
  boardPart: timerBoardPart,   // state that lives with an open board
  boardViews: Object.freeze([BoardTimer]),   // a card drawn over the board
  viewMenu: Object.freeze([TIMER_MENU]),     // a row in the board menu's View
  words: TIMER_WORDS,
});
```

`PagePlugin` (in `@notorious/app/plugin`) has parts for the rest: toolbar rows, panels docked at the board's
edge, layers on the board's surface, dialogs, Settings sections, the people bar, and a block kind's drawing
and view. The handlers see only the `PluginPort`, a narrow interface the app gives them. If the plugin
needs a part the app does not take yet, add that part to the interface in the same change, with a story and a
test. `packages/plugins/README.md` lists every part and the plugin that first used it.

## 7. A block kind

A plugin that owns a kind, such as `packages/plugin-stickies`, adds three things to the above:

1. **The kind's wire shape** is the core's: add the kind name to the protocol's `BLOCK_KINDS` and its style
   fields in `packages/protocol`, since every process reads a board whatever the switch says.
2. **The kind's model**, the plugin's. In the model entry, `kinds` holds a definition made with
   `defineBlock`: its schema, sizes and rules, and its **export writers for Markdown, CSV and JSON Canvas**.
   A kind ships with its export in the same change; a kind with no export is not finished (see
   `packages/plugin-stickies/src/stickyDefinition.ts`). Data and pure functions only.
3. **What a person sees**: a `BlockKindPart` in the page part's `blockKinds`, with the `drawing` the canvas
   draws and hit tests (built on `@notorious/canvas/plugin`) and the `view` the app shows: the card, the
   editor, the add tool and flyout, toolbar sections and menu rows. A kind's drawing and its view each read
   a block's data the same way at every zoom.

Then read `docs/features/` for how an existing kind is described to users, and add the kind to the pages
there that list kinds. Add the kind's tool to the rail through the part, not by editing the rail.

## 8. Compose it

Add the plugin in four places in `apps/desktop/plugins/`, each a one line import and one list entry, in the
table's order:

- `core.ts`: `TIMERS_COMMANDS` in `CORE_PLUGIN_PACKAGES`, from `@notorious/plugin-timers/commands`.
- `model.ts`: `TIMERS_MODEL`, from `@notorious/plugin-timers/model`.
- `page.ts`: `TIMERS_PAGE`, from `@notorious/plugin-timers`.
- `words.ts`: `TIMERS_WORDS`, from `@notorious/plugin-timers/words`.

`apps/desktop/plugins/tests/composition.test.ts` proves each plugin that names a package is composed exactly
once for the page, and for the core when it has commands, that every command of a plugin is one its
manifest owns, and that every view command has its handler.

## 9. Tests

- Unit tests for every function, with ordinary, boundary and hostile inputs, in `tests/`. Put plugin
  commands' tests next to the plugin (`tests/timerCommands.test.ts`).
- Adversarial tests, always: prototype names, oversized input, look-alike and invisible characters,
  script-shaped text (which must stay text), an agent out of scope, and the paths real people take. The
  shared kit is `#test-kit` (`tools/adversarial.ts`).
- Import `#every-plugin-model` first in a test that asks who owns a kind or a command, so the app's
  plugins are joined.
- Test the words in other languages: `#plugin-words` draws the plugin's views in the accented
  pseudo-language and reads every message with hostile text in each argument.
- A part that can fail gets its handling and a fault-injection test that breaks it.

## 10. Stories

Every component the plugin adds has a story in `stories/`, in light and dark, with every state: default,
hover, pressed, focus, disabled, empty and error where they apply. See [ui-components.md](ui-components.md)
for the commands, the checks and the screenshot baselines.

## When the format changes

Changing what a plugin writes to a vault is a format change, and every format change is versioned and ships a
migration.

- **A new block field or shape in the core's board** is a board format step: `deno task migration:new
  "describe the change"` writes the step, its test and its fixture and raises the version. Read
  `packages/model` for how steps are written. `deno task migration:check` holds every step chained, tested
  and idempotent, and the golden fixtures prove old boards still open.
- **A change to the data only your plugin writes**: raise `version` in its model entry and add the step to
  `migrations` there, with a test that old data comes out right and a second run changes nothing. Joining
  refuses a downgrade, so a device that ran the newer version does not silently write the older one.
- Synced files are written once and never changed. A migration writes new files; it never edits one in place.

## Finish

- A `README.md` in the package: what is there, what it may depend on.
- A changeset in `.changeset/`, and `deno task licenses:notices` if you added a dependency.
- `deno task mcp:reference` and `deno task code-mode:reference` if the plugin has commands.
- `deno task verify`, then the pull request, saying what the plugin does, what is off by default and what is
  unreleased, and what tests cover it.
