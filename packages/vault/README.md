# @notorious/vault

Vault folders, chunk logs, snapshots and blobs; the app state store. Runs the vault I/O worker.

- Every vault file is read and written through `VaultStorage` from `@notorious/storage`: list, read,
  create once and remove. `openVault` and `createVault` (`src/vault.ts`) open the vault folder with
  the local folder adapter, `LocalFolderStorage` from `@notorious/storage-local`, the fence around
  one vault folder; no other file here imports it or names a `Deno` API, which the boundary check
  enforces. The crash journals and the app state live in the app data folder and the export worker
  writes into the folder the person chose, so those files reach the disk themselves.
- An encrypted vault (a request, ADR-0339): its `notorious.json` names an `encryption` and holds a
  key check, and `openVault(folder, key)` and `createVault(folder, now, key)` return a storage that
  seals every other file (`SealingStorage` from `@notorious/storage`). A missing key is `VaultError`
  `key_missing`, a key whose check differs `other_key`; a sealed file that fails to open is skipped
  and listed like a damaged one. A format 1 manifest reads as a plain vault, and a plain vault is
  still written as format 1 (`src/encryption.ts`, `src/vault.ts`).
- Turning a plain vault encrypted while it is open (a request, ADR-0340): a vault of plain files is
  opened through a `ConvertibleStorage` (`src/convertibleStorage.ts`) that passes everything through
  until `VaultService.beginEncryption(key)`, then creates every file sealed and reads either way,
  and becomes strict when `stepEncryption` has sealed the last file. `Conversion`
  (`src/encryptExisting.ts`) seals a file beside its plain copy in a `sealing/` folder, reads it
  back, removes the plain file, creates the sealed one and removes the staged copy, then swaps the
  manifest in last; `openVault` finds a vault with a staged manifest and opens it as converting.
- `encodeChunk`, `decodeChunk`, `encodeSnapshot`, `decodeSnapshot`: the chunk and snapshot file
  formats, each checked by hash before it is read.
- `DocumentStore`: one document folder. Opens from the best snapshot plus later chunks, saves new
  edits as this replica's next chunk, and compacts to a snapshot that is identical on every device.
- `compactDocument`: in idle time, a snapshot of a document's chunks and the removal of what an
  earlier snapshot holds; for a board, thinning its history past the vault's retention setting into
  archive pieces of hourly checkpoints, folded to one a day after a year (`thinning.ts`,
  `folding.ts`, `archive.ts`).
- `createBoard`, `openBoard`, `openTree`: boards and the vault tree on top of the store.
- `putBlob`, `getBlob`: images and files stored once per vault by their SHA-256.

A clock that is wrong or was moved never costs an edit (`clockHistory.test.ts`): thinning goes by
the board's own change times, so changes stamped an hour or a year back, a year ahead and then back,
repeated by a daylight saving change or made in the same millisecond may cost old history its fine
grain, but every block and every change stays, either one by one or in an hour's checkpoint.

The byte formats are in vault-format.md and the measurements in ADR-0007;
`deno task benchmark:vault` runs the benchmark.

May depend on: `@notorious/protocol`, `@notorious/model`, `@notorious/storage` and, from
`src/vault.ts` alone, `@notorious/storage-local` (see engineering.md).
