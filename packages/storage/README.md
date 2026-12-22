# @notorious/storage

The storage interface a vault's files are read and written through (a request, ADR-0333). It is
shaped by the vault format rather than by any backend: files are written once, whole, and never
changed, and each folder of changes has one writer, so `VaultStorage` has four operations and no
rename or overwrite. vault-format.md, "Where a vault is stored", describes how it fits with the
local folder and the backends to come.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its errors.
- `@notorious/protocol`, for the names Windows reserves, which no vault path takes.

## What is here

- `module.ts`, the interface: `VaultStorage` (`list`, `read`, `create`, `remove`), `StoragePlace`
  (whether the storage is still the one opened), the errors every adapter throws
  (`StorageMissingError`, `StorageExistsError`, `StorageTooLargeError`, `StorageFailedError` and the
  fence's `VaultFenceError`), the vault path rules every adapter checks a path with
  (`parseVaultPath`), and three helpers over the operations (`readText`, `createText`, `hasFile`).
- `memory.ts`, the in-memory adapter, `MemoryStorage`, for tests that need a vault without a disk.
  It can be filled up like a disk and taken away like a moved folder.
- `tests/conformance.ts`, exported as `@notorious/storage/conformance`: the suite every adapter
  passes, with ordinary, boundary and hostile inputs (paths escaping the vault, prototype names,
  oversized files, values that are not bytes, a create racing another, a full disk, storage taken
  away while open). An adapter's own test file calls `storageConformance` with a way to open a fresh
  storage.

- `src/sealedFile.ts` and `src/sealingStorage.ts`, exported from `module.ts` (a request, ADR-0339):
  the sealing both the vault and sync use. `SealingKey.from(bytes, purpose)` derives an AES-256-GCM
  key and a key check with HKDF-SHA256 for the purpose `files` (an encrypted vault's files), `sync`
  (the files sent to a backend, the bytes sync has always used) or `caches` (this device's caches),
  so one 32-byte key serves a vault and a file sealed for one purpose never opens under another.
  `seal` binds the file's header and vault path in as associated data; `open` refuses a file cut
  short, lengthened, changed, moved from another name, not sealed, newer or sealed with another key
  by name (`SealedFileError`, `SealKeyError`). `SealingStorage.over(storage, key)` is a
  `VaultStorage` that seals what it creates and opens what it reads, leaving `notorious.json` in the
  clear, and passes the conformance suite. The storage under it is opened with `sealedLimit()` bytes
  of room.
- `remote.ts`, exported as `@notorious/storage/remote`: what every remote adapter shares. It checks
  an endpoint before anything is sent (`parseRemoteEndpoint`: https only but to this computer, no
  credentials, query or look-alike host), sends each request without following a redirect and with a
  deadline and a size limit (`sendRemote`), reads a server's XML with no entity expansion
  (`readXml`), and refuses a backend that overwrites a file it was asked to create only if absent
  (`checkRefusesOverwrite`, `StorageOverwritesError`). The S3-compatible adapter is
  [`@notorious/storage-s3`](../storage-s3/README.md) and the WebDAV one
  [`@notorious/storage-webdav`](../storage-webdav/README.md).

No file here reaches a disk, and none reaches a network but through the `fetch` a remote adapter
hands to `sendRemote`; the boundary check refuses any use of `Deno` in them. Each backend is an
adapter package of its own: the local folder's is
[`@notorious/storage-local`](../storage-local/README.md).
