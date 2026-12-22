# @notorious/plugin-sync

The sync plugin (a request, ADR-0333): the commands that add, test, pause and remove the open
vault's storage backends and show its sync key, Settings, Storage and the Storage row on the vault's
sidebar. It is one more feature moved into a package of its own (ADR-0364, ADR-0383), and the first
that draws outside a board; its manifest is the `sync` row of `@notorious/plugins`, which names this
package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and its MCP gateway.
- `module.ts`: `SYNC_PAGE`, everything the plugin hands the page.
- `src/syncCommands.ts`: `app.storage.add`, `.test`, `.pause`, `.remove` and `.key.show`, app
  commands the person runs; none is an MCP tool, since each takes a secret, chooses where the
  vault's files go or answers one.
- `src/syncViews.tsx`: Settings, Storage (`settingsViews.storage`), its actions made from the app's
  `AppCommandPort`, and the Storage row (`vaultSidebarRows`), shown once the vault has a backend.
- `src/storageBackends.tsx`: the backends' list, the Add backend dialog with its checks, Remove
  asked first and Show sync key.
- `src/storageSidebar.tsx`, `src/storageStatus.ts`: the Storage row and how each backend's status
  reads.

## What stays the core's

The sync providers and their adapters (`@notorious/storage/remote`, `@notorious/storage-s3`,
`@notorious/storage-webdav`), the sync engine and worker (`@notorious/sync`,
`apps/desktop/syncThread.ts`), each fenced to its vault's folder and its backend's one host; the
vault format and the rule that each change folder has one writer; the backends this device keeps,
their credentials and the vaults' sync keys (`packages/core/src/storageBackends.ts`,
`storageSecrets.ts`); and the sync loop (`storageSync.ts`), which the core runs only while this
plugin is on (`syncPlugin.ts`). The plugin's words are its own (ADR-0401): its English is `words.ts`
(`./words`), which the app's second script carries, said through its words part
(`src/syncWords.ts`), which its `PagePlugin` hands the page, and `tests/syncWords.test.ts` reads
every one in the accented and mirrored languages.

## Tests and stories

`tests/` holds the commands', the views' and the form's tests. The core's answers and the switch are
tested in the core (`packages/core/tests/syncPlugin.test.ts`, `storageBackends.test.ts`,
`storageSync.test.ts`), resuming with a real sync worker in the app
(`apps/desktop/tests/syncResume.test.ts`), and that no command is an MCP tool through the app's
composition (`apps/desktop/plugins/tests/syncCommands.test.ts`).
`stories/storageBackends.stories.tsx` draws Settings, Storage and the Storage row in both themes
(`App/Settings storage`).
