# @notorious/sync

The sync worker (a request, ADR-0333 and its addendum): it keeps a vault folder on this machine in
step with a storage backend the person brings, an S3-compatible bucket or a WebDAV folder. The vault
folder stays the primary copy; the worker is a thread of its own, so nothing on the canvas waits on
it. vault-format.md, "Where a vault is stored", and security.md describe how it fits.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its schemas and errors.
- `@notorious/protocol`, whose worker channel it answers on.
- `@notorious/storage`, the interface every side is reached through.
- `@notorious/storage-local`, `@notorious/storage-s3` and `@notorious/storage-webdav`, from its two
  openers alone (`src/workerOpeners.ts`, `src/backends.ts`).

No package imports it: the shell host starts its worker (`apps/desktop/syncThread.ts`). No file of
it names a `Deno` API; the boundary check refuses one.

## What is here

- `src/syncKey.ts`: `SyncKey`, the vault's 32-byte key derived for the `sync` purpose. The sealing
  itself (AES-256-GCM, the path and header bound in, a backend's copy cut short, changed, moved or
  sealed with another key refused by name as `SealedFileError` or `SyncKeyError`) moved to
  `@notorious/storage` in a request, below both the vault and sync, with its tests and the same
  bytes on the wire. An encrypted vault's files are sealed once by the vault and sealed again here
  (ADR-0339).
- `src/vaultFiles.ts`: walking every file of a side, which files the vault's rules remove and when a
  removal was the rules' (`FolderIndex`), and the order files are copied in.
- `src/syncPass.ts`: `fullPass` (lists both sides) and `pushPass` (lists this device and trusts the
  record). A pass pairs the two sides by their `notorious.json` before copying anything
  (`SyncVaultError`), copies what each side lacks, carries the vault's own removals to the backend,
  and never removes a file here on the backend's word.
- `src/syncRecord.ts`: `SyncRecord`, the files on both sides at the last pass, kept in the app data
  folder as write-once numbered files.
- `src/vaultSync.ts`: `VaultSync`, the loop: a full pass at start and every five minutes, a push
  after each save and every 30 seconds, retries that wait longer each time, and its statuses
  (`src/syncStatus.ts`).
- `src/syncMessages.ts` and `src/worker.ts`: the worker and its messages, `sync.start`, `sync.run`,
  `sync.stop` and the `sync.status` notice.
- `src/syncWarden.ts`: the vault worker's word on removals and held files (ADR-0444). The worker
  parses no vault content: `PortWarden` asks on the port the core made between it and the vault
  worker which files gone from one side the vault's rules removed, and `NO_WARDEN` vouches for
  nothing, so a pass without one removes nothing. No file here holds the vault key's content
  purposes as a string; the boundary check refuses one.
- `src/backends.ts`: the backends (`SYNC_BACKEND`), the one host and port each is fenced to
  (`backendFence`), and the fenced `fetch` they are opened with.

Its tests run against in-memory storage and against the in-process fake S3 and WebDAV servers the
adapters export, never a real account: two devices at once, a connection dropped mid-upload, files
cut short or changed on the server, the wrong key, another vault, a vault folder moved while
syncing, and two devices ending with the same files. `apps/desktop/tests/syncThread.test.ts` runs
the fenced worker for real over real vault folders, and `deno task benchmark:sync` holds the local
budgets with it running.
