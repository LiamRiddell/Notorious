# @notorious/storage-local

The local folder adapter of the storage interface (a request, ADR-0333), and the first layer of the
per-vault fence (security.md). The vault worker opens a vault folder with `LocalFolderStorage` and
then reads and writes only through `VaultStorage`; this package is the one place a vault's files
meet the disk.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its errors and the log.
- `@notorious/storage`, the interface it implements.

Only `@notorious/vault` imports it, and inside the vault only `src/vault.ts`, which opens and makes
vault folders.

## What is here

- `LocalFolderStorage`: every path through the vault-name allowlist, its real location (after links)
  inside the vault, no write through a link, every operation stopped with `vault_moved` once the
  folder is moved or replaced, and a new file written whole beside its name as
  `<name>.<random>.part`, flushed, then linked into place so it never replaces anything. A file past
  the size limit is refused before it is read. `make` turns an empty or new folder into a vault's
  home; a folder with anything in it is refused.
- `storageFailure`: what the disk raised, as the storage errors, so a full disk or a refused folder
  keeps the system's own words and the vault never reads a Deno class.

Its tests run the conformance suite from `@notorious/storage/conformance` against a temporary
folder, with a disk that fills up partway, and test the fence's own cases: links in and out of the
vault, a folder moved or replaced while open, and names no vault takes.

`tests/writeFaults.test.ts` breaks each step of a write on a real folder: no space for the temporary
file, a write cut off at any byte, short writes, no hard links on the disk, no space to link or
rename, no space to make a folder, a folder that refuses writes, and a vault folder that goes away
and comes back or is replaced by another. Each ends in a whole file or a refusal by name that leaves
no file and no temporary file, and the same write works once the fault is gone.
