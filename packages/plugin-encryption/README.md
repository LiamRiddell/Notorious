# @notorious/plugin-encryption

The encryption plugin (a request, ADR-0340): Encrypt, which seals an open vault's plain files in
place, and Encryption in Settings, Vault, with its confirmation, its progress, Carry on and Show the
key. It is one more feature moved into a package of its own (ADR-0364, ADR-0398); its manifest is
the `encryption` row of `@notorious/plugins`, which names this package as its `codePackage`. The
core keeps it on while any open vault is encrypted (ADR-0362).

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/app/plugin` and React. No
core package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the command alone, data only, for the core and its MCP gateway.
- `module.ts`: `ENCRYPTION_PAGE`, everything the plugin hands the page.
- `src/encryptionCommands.ts`: `app.vault.encrypt`, an app command the person runs; it is not an MCP
  tool, since it chooses where the vault's key goes.
- `src/encryptionViews.tsx`: Encryption in Settings, Vault (`settingsViews.encryption`) and its
  actions made from the app's `AppCommandPort`.
- `src/vaultEncryption.tsx`: the section itself, the confirmation and the key dialog.

## What stays the core's

Every cryptographic primitive and the sealed file format (`@notorious/storage`), the vault's
encrypted read and write path and the conversion (`@notorious/vault`), the sealed search index
(`@notorious/search`), the vault keys (`packages/core/src/vaultEncryption.ts`), the key store and
the credential worker (`packages/core/src/keyStore.ts`, `apps/desktop/credentialThread.ts`),
resuming a conversion a quit or a crash cut off, making a vault encrypted (`app.vault.create` with
`encrypted`), unlocking (`app.vault.unlock`), showing the key (`app.vault.key.show`) and the lock
that keeps this plugin on (`packages/core/src/pluginSettings.ts`). So a build without this package
opens, reads and writes an encrypted vault sealed, and never plain. The plugin's words are its own
(ADR-0401): its English is `words.ts` (`./words`), which the app's second script carries, said
through its words part (`src/encryptionWords.ts`), which its `PagePlugin` hands the page, and
`tests/encryptionWords.test.ts` reads every one in the accented and mirrored languages.

## Tests and stories

`tests/` holds the command's, the views' and the section's tests. The core's answers are tested in
the core (`packages/core/tests/vaultEncryption.test.ts`, `pluginDefaults.test.ts`); the switch, a
build without this package, a crash mid-encryption and that no key or plaintext leaks through the
app's composition (`apps/desktop/tests/encryptionPlugin.test.ts`); and that no command is an MCP
tool (`apps/desktop/plugins/tests/encryptionCommands.test.ts`).
`stories/vaultEncryption.stories.tsx` draws Encryption in each state in both themes
(`App/Vault encryption`).
