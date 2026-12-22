# @notorious/storage-webdav

The WebDAV adapter of the storage interface (a request, ADR-0333): a vault kept in a folder on
Nextcloud, ownCloud, Apache `mod_dav` or another WebDAV server. The sync worker opens it with the
folder's address and the login a person added, and then reaches the folder only through
`OpenStorage`; vault-format.md, "Where a vault is stored", describes how it fits.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its schemas and errors.
- `@notorious/storage`, the interface it implements, and `@notorious/storage/remote`, the fence
  every remote adapter shares.

Only the sync worker imports it, in its opener alone (`packages/sync/src/backends.ts`), and then
reaches it through the storage interface. It imports no library and names no `Deno` API: it reaches
the network only through the `fetch` it is given, which the sync worker fences to the backend's one
host. Its fake server is exported as `./fake` (`tests/fakeWebDavServer.ts`) for the sync worker's
tests.

## What is here

- `openWebDavStorage(options, hooks)`: reads the settings through `WEBDAV_OPTIONS` (the folder's
  address, the user name and password), checks the address (https, or http to this computer only; no
  credentials, query or look-alike host in it), then puts a probe file twice with `If-None-Match: *`
  and refuses a server that lets the second put through (`StorageOverwritesError`) before any vault
  file is sent.
- `src/webDavStorage.ts`: the four operations. A create is a `PUT` with `If-None-Match: *`, and when
  its folder is missing the folders are made with `MKCOL` and the put sent once more; a listing is a
  `PROPFIND` with `Depth: 1`; a removal looks the path up, refuses a folder and deletes the file
  only while its ETag is the one it saw (`If-Match`), since a `DELETE` of a folder removes all of
  it.
- `src/multistatus.ts`: the `207 Multi-Status` XML read through a schema, with no entity expansion,
  and each `href` held to the folder's own address, so an entry on another host, outside the folder
  or with a name no vault takes is left out.

Its tests run the conformance suite from `@notorious/storage/conformance` against an in-process fake
WebDAV server (`tests/fakeWebDavServer.ts`), never a real account, and the hostile cases: a
redirect, a multistatus cut short, oversized or declaring entities, entries pointing elsewhere, a
server that overwrites, answers slowly or drops partway through, a folder answered with a page, and
look-alike or credential-bearing addresses.
