# @notorious/plugins

The first-party plugins: one manifest for each feature a person can switch, the host that turns them
on and off while the app runs, and the reading of the two places a switch is set besides its default
(the choices kept on the device and a developer's `NOTORIOUS_PLUGINS` value). The decision is
ADR-0357 and the page is plugins.md.

May depend on: `@notorious/validation` only (see engineering.md). The commands, the MCP gateway, the
core and the app depend on it; it depends on none of them, so a plugin's manifest is data every
layer can read.

## What is here

- `src/pluginTable.ts`: the manifests (id, data version, core, default, group, block kinds,
  dependencies, commands, rail tools, export formats, migration steps, release state) and their
  lookups, all by `Map`.
- `src/pluginHost.ts`: `PluginHost`, a process's state of every plugin, the code each plugin
  contributes, and changes announced to listeners; without the developer switch it holds back every
  unreleased plugin (ADR-0403).
- `src/pluginOverrides.ts`: reading the stored choices and the environment value through
  `@notorious/validation`, never trusting a name, a value or a size.
- `src/pluginParts.ts`: `PluginParts`, the parts plugin packages hand a layer, each shown while its
  plugin is on (ADR-0364).

Nothing here loads code by name, path or address: only first-party plugins exist.

## How to extract a plugin

One plugin for each change, a pure move with no behavior change while it is on (ADR-0364). The
timers plugin (`packages/plugin-timers`) is the worked example: read its README and its diff first.

1. **Claim and branch.** Claim the plugin's issue on the board, branch from `develop`.
2. **Find what it owns.** Search for its commands and block kinds (its package's model entry,
   `model.ts`, declares them, a request), its files and its words, in `packages/` and
   `storybook/harness/`. List each place it shows: command definitions, page handlers, board
   controller state, board store fields, views, toolbar and menu rows, canvas drawing and input,
   export writer, migrations, tests and stories.
3. **Make the package.** `packages/plugin-<name>/` with `deno.json` (`@notorious/plugin-<name>`, the
   app's compiler options when it draws anything, exports `.` and, when the core needs its commands,
   `./commands`), `module.ts`, `commands.ts`, `README.md`, `src/`, `tests/`, `stories/`. Add it to
   the root `deno.json` workspace.
4. **Name it in the manifest.** Set `codePackage: "@notorious/plugin-<name>"` on its row in
   `src/pluginTable.ts`. Without it the boundary check refuses the folder.
5. **Move with history.** `git mv` each file the plugin owns into the package; move the plugin's
   parts out of shared files (a command table, a handler map, a menu) into files of its own there.
   Delete what moved. No re-export at any old path.
6. **Hand its parts in through the interfaces.** Its commands as a `CommandPlugin`
   (`@notorious/commands`); everything the page takes as one `PagePlugin` (`@notorious/app/plugin`):
   `handlers` (they see only `PluginPort`), `boardPart` for state that lives with an open board
   (presence fields go in `PluginPresence`), `boardViews`, `viewMenu`. State the board store held
   moves into the plugin (as `timerShown.ts`). If the plugin needs a part the app does not take yet
   (a toolbar row, a canvas drawing, an export writer), add that part to the interface in the same
   change, read through `PluginParts`, and document it in plugins.md. A part that hears the board's
   snapshot, patches or events, or calls the core, uses `loaded`, `patched`, `event` and
   `BoardPartHost.call` (the voting plugin, ADR-0370); rows in the main menu's Edit are `editMenu`
   and in its View `mainMenuView`; a toolbar row's popover is `toolbarPanels`, and Escape reaches a
   part through `dismiss`. Edit and selection commands need nothing more: the app's board worker is
   composed with the same `CommandPlugin` list, so they plan on the board (ADR-0369); a plan reads
   the board as `PlanBoard`. Data the board stores stays the core's, readable with the plugin off,
   and reaches the plugin through its host (the tags plugin's seam, plugins.md). A part that moves
   the board's camera or hears everyone's presence change uses the host's camera and `glide`,
   `changed`, `cursors`, `drawn` and `personMoved`, and rows in the people bar's menus are
   `peopleMenu` (the presence plugin, ADR-0373). A view on the board's surface under the toolbar is
   `boardLayers`, a docked panel `boardPanels` (given `BoardPanelProps`, with the board's frames and
   what their pictures are painted with in `frames`, ADR-0399) and one after the people
   `presenceTrailing`; a part that places things over the blocks reads the board as drawn
   (`BoardPartHost.scene`), follows the camera (`moved`), hears the Comment tool (`pressed`) and
   runs board commands with the person's undo (`BoardPartHost.run`) (the comments plugin, ADR-0374).
   Chrome state the shared menus read (a panel's open state) stays in the board store. A view in the
   board's side panel is `sidePanelViews`, given the board's record (`BoardRecordPort`) to read and
   draw through, and a handler that opens the panel or views a past moment uses `PluginPort`'s
   `setSidePanel` and `viewPast` (the history plugin, ADR-0378). A dialog a command opens over the
   board is `boardDialogs`; a part that runs a vault command with its answer, pastes a fragment or
   reads a block's text uses `BoardPartHost.request`, `paste` and `blockText`, and a handler that
   runs the style panel's steps uses `PluginPort.savePreset` and `applyPreset` (the templates
   plugin, ADR-0380). What a plugin adds to notes, a card's colors and an edited note's lines and
   extensions, is `note`, its editor part loaded with the note's editor and drawing with
   `@notorious/app/noteEditor` (the Solve plugin, ADR-0381). A section of Settings is
   `settingsViews` and a row under This vault on the vault's sidebar `vaultSidebarRows`, each given
   the app and an `AppCommandPort` or what opens its section; a loop the core runs for the plugin
   stays the core's and follows the switch (the sync plugin, ADR-0383). The Thread view is
   `sidePanelViews.thread`, reading a vault thread through `BoardRecordPort.thread`, and the models
   section of Settings, Agents is `settingsViews.agents` (the AI agent plugin, ADR-0382). An editor
   of parts of the kind's blocks that takes the board's keys first while it holds something (a
   table's cells) is `boardEditor`, a `BoardEditor` made for each open board and reaching the board
   through `BoardEditorHost`; the toolbar and the card layer read what it holds through the held
   cell's contract (`CellSource`), and the commands its rows run are named for the page by a literal
   union in the kind-view contract (`TableCommand`), proved equal to the plugin's own (the tables
   plugin, ADR-0389). A handler that reads the blocks as drawn, asks whether an edit is open,
   selects or unwraps frames uses `PluginPort`'s `drawn`, `editing`, `select` and `unwrapSelection`,
   and a check the shared menus read too stays a core file the plugin imports from
   `@notorious/app/plugin` (`groupRefusal`; the groups plugin, ADR-0392). An edit the core's own
   features make with the plugin's stored data (restoring a past version, discarding a thread,
   duplicating, importing) stays the shared packages', owned by the manifest so the registry refuses
   it while off, and a plan reads a line as `PlanConnector` (the connectors plugin, ADR-0393). A
   feature's editing view that is no kind's (a line's toolbar, menu rows, label editor and dropped
   line's picker) is `lines`, a `LinesPart` the shared readers ask for only while the plugin is on,
   and the per-board editors in it are gated by the switch as `boardEditor` is; gestures in the
   canvas's input stay the core's and only name the plugin's commands (ADR-0397). A handler that
   runs a core action a core command shares (New sub board, which the board picker's New board runs
   too) reaches that one action through a narrowed member of `PluginPort` (`links.newSubBoard`), and
   a core view's make row names the plugin's command through `PluginRowCommand` (the sub boards
   plugin, ADR-0395). A part that holds the whole screen takes every key first
   (`BoardPart.screenKey`), may take a link before the board jumps (`follows`), hears the board's
   frames change (`framesChanged`) and its plugin turned off (`off`), and draws in place of the
   chrome through `presentingViews`; it reads the board's frames in the order of frames, a frame's
   rectangle, a camera cut and the selection through the host's `frames`, `frameRect`, `setCamera`
   and `select` (the presentations plugin, ADR-0396). A section inside a core Settings page is one
   more key of `settingsViews`, and a feature that guards data keeps every read and write of it, and
   what the data needs to open, in the core, so a build without the package never reads it
   unguarded; only the switch's parts move (`settingsViews.encryption`; the encryption plugin,
   ADR-0398). A board editor that takes files dropped on its blocks answers `dropTarget`, runs its
   plugin's view commands through `command` (reached from a handler by `PluginPort.editorCommand`,
   which the `#plugin-port` stand-in answers), and opens, keeps and saves files only through its
   host's `openFiles`, `storeFile`, `primePicture`, `saveDialog` and `saveRowFile`; the core keeps
   checking each file in the vault worker's fence, and while the plugin is off a drop on its place
   adds nothing and says so (a table's row files, ADR-0400).
7. **Import only interfaces.** From a plugin package: `common`, `validation`, `protocol`, `plugins`,
   `commands`, `model/blocks`, `model/fragment`, `model/plugin`, `ui`, `i18n`, `app/plugin`,
   `app/page`, `app/noteEditor` and `app/fieldEditor` (each from a module loaded on first use only,
   since both wait for CodeMirror's second script), React; another plugin package only through
   `dependsOn`. If the plugin needs more of the app, export it from `packages/app/plugin.ts`.
8. **Compose it once.** Add it to `apps/desktop/plugins/core.ts` (when it has commands) and
   `apps/desktop/plugins/page.ts` (when it has page parts), in table order. Nothing else names it.
   Tests that run its edits through a real board worker or actor go in `apps/desktop/tests/` or
   `apps/desktop/plugins/tests/`; a core package's test that only needs a call planned hands its
   registry a stand-in.
9. **Fix every reader.** Tests that used the plugin as an example switch to another optional plugin;
   the Storybook harness reaches its parts through the composition (`pluginComposition.ts`,
   `makeBoardParts`, `PluginBoardViews`) and its files by their new paths.
10. **Move its words** (ADR-0401). Take the ids only the plugin says out of the app's catalog
    (`packages/app/src/messages/`) into its `words.ts`, a `PluginWordsSlice` exported as `./words`
    that imports nothing but the type, and list it in `apps/desktop/plugins/words.ts` in table
    order. Make its words part in `src/` (`pluginWords<typeof SLICE>("<id>")`, the slice imported as
    a type only), say every word through it (`translate`, `useTranslate`, `worded`; a field's label
    as `() => translate(id)`), and hand it in as `PagePlugin.words`. An id the core or another
    plugin says too stays the app's. Take its files out of `PLUGIN_SLICE_OWNERS` once they say none
    of the catalog's slices. Its tests import `#plugin-words`
    (`tools/testComposition/pluginWords.ts`), which hands every plugin's words in; bring back its
    accented, mirrored and pseudo-language checks there with `inLanguage` and read every message
    with `pluginWordsProblems` (`tests/<id>Words.test.ts`), and its stories' with
    `speaksPluginWords` (`storybook/harness/pluginLanguagePlays.ts`).
11. **Test it.** Move its tests; add tests for its parts (commands, handlers through a `PluginPort`,
    board part, menu) with ordinary, boundary and hostile input, and run
    `apps/desktop/plugins/tests/composition.test.ts`. Run its stories in both themes. A handler's
    test builds its port with `pluginPortStandIn(overrides)` from `#plugin-port`
    (`tools/testComposition/pluginPort.ts`), which answers every member with a recording no-op and
    takes the test's own members over them; never write the whole port out by hand. A new member of
    `PluginPort` gets its stand-in there, once, and no plugin's test changes.
12. **A block kind, when the plugin owns one** (the stamps plugin, `packages/plugin-stamps`, is the
    worked example; ADR-0364 addendum):
    - **Its model** (ADR-0368): leave its wire shape in the protocol (`BLOCK_KINDS`, its style
      fields). `git mv` its definition from `packages/model/src/blocks/<kind>.ts` into the package
      (`src/<kind>Definition.ts`), importing the model only from `@notorious/model/blocks`, and take
      it out of `BLOCK_DEFINITIONS` and `blocks.ts` with no re-export. Hand it in as a `ModelPart`
      (`@notorious/model/plugin`: `{ plugin, kinds, migrations }`, data and pure functions with no
      I/O) from a data-only `model.ts` entry (`./model` in `deno.json`), with the plugin's own
      migration steps, each listed in its manifest; name the part in the `PagePlugin`'s `model` and
      add it to `apps/desktop/plugins/model.ts`. Every process that reads a board joins that list
      (`modelJoin.ts`), so nothing else changes in the workers or their fences. A kind whose
      definition the core relies on stays in the model, and the plugin hands no part: the frame, the
      board's one container kind, whose membership every process keeps (the frames plugin,
      ADR-0387), and the group, whose members every process fits it to (the groups plugin,
      ADR-0392); the core's tests that need its drawing or view use a stand-in.
    - A shared reader that names the kind's helpers reads the kind's definition instead (as
      `blockVariant` reads `fields.stamp` and the kind's own style); a reader made at load from the
      definitions reads them when asked (`isAddTool`); a test that indexes `BLOCK_DEFINITIONS` reads
      `definitionOf` and `KNOWN_KINDS` (each package's `tests/knownKinds.ts`). Tests of the kind's
      model through the full model or a board actor live with the app's composition
      (`apps/desktop/plugins/tests/`, `apps/desktop/tests/`), which joins the list first.
    - `git mv` its drawing from `packages/canvas/src/blocks/` and its view folder from
      `packages/app/src/blocks/<kind>/` into the package; import the canvas only from
      `@notorious/canvas/plugin` and the kind-view contract from `@notorious/app/plugin`, adding to
      either entry what the kind needs.
    - Take its entry out of `BLOCK_DRAWINGS` and `BLOCK_VIEWS`; hand the kind in as a
      `BlockKindPart` (`{ kind, drawing, view }`, the view naming its model part's definition) in
      its `PagePlugin`'s `blockKinds`.
    - Move kind-specific code out of the shared readers into a field of the view (as `similarWords`
      left `similarRows.ts`). A reader that lists kinds reads `viewsInOrder()` when asked, never a
      list made at load (as `lineDrop.ts`'s `allDropKinds()`, a reader since the stickies plugin).
    - Tests: the drawing's and the view's in the package, composing the page first when they draw
      through the canvas (`paintBlock`); the shared tests stop listing the kind (`HANDED_IN` in
      `blockViews.test.tsx`). `composition.test.ts` proves every kind is drawn once composed.
    - Its canvas stories' module leaves `storybook/canvasCoverage.json`, and its stories move to the
      package's `stories/`; the harness modules that read the rail import `pluginComposition.ts`
      first.
    - What the board's own commands and readers take of the kind's data (the sticky's sizes, which
      the board's paste takes) stays the model's, and a shared reader that needs the definition
      reads `blockDefinition(kind)` when asked (the stickies plugin, ADR-0384). A core package's
      test that uses the kind as its example card joins it through test tooling under `tools/` (as
      `#sticky-kind`, `#sticky-drawing` and `#sticky-page`), imported first.
    - Run the pan and zoom probe at 10,000 blocks and at 10,000 of the kind before and after.
13. **Shrink the list.** Lower each file it left in `tools/style/oversizedFiles.json` to its new
    length; a listed file never grows, so move code out rather than in.
14. **Check.** At idle priority, one at a time: `deno check` and `deno lint` on the touched
    packages, `deno fmt`, the touched packages' tests, `deno task style`, `deno task boundaries`,
    `deno task mcp:reference` when commands moved, and the affected Storybook files.
15. **Write it down.** Its row in plugins.md's files table, its package in engineering.md, a
    changeset.

The protocol's wire shapes stay the core's in every plugin. Every plugin's own words are its
package's; a plugin file that also says a core word (one the core or a second plugin says too, such
as `u.close`) is named in `PLUGIN_SLICE_OWNERS`.
