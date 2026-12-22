# @notorious/storage-s3

The S3-compatible adapter of the storage interface (a request, ADR-0333): a vault kept in a bucket
on AWS S3, Cloudflare R2, Backblaze B2 or MinIO. The sync worker opens it with the settings and
credentials a person added, and then reaches the bucket only through `OpenStorage`; vault-format.md,
"Where a vault is stored", describes how it fits.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its schemas and errors.
- `@notorious/storage`, the interface it implements, and `@notorious/storage/remote`, the fence
  every remote adapter shares.

Only the sync worker imports it, in its opener alone (`packages/sync/src/backends.ts`), and then
reaches it through the storage interface. It imports no library and names no `Deno` API: it reaches
the network only through the `fetch` it is given, which the sync worker fences to the backend's one
host. Its fake server is exported as `./fake` (`tests/fakeS3Server.ts`) for the sync worker's tests.

## What is here

- `openS3Storage(options, hooks)`: reads the settings through `S3_OPTIONS` (endpoint, region,
  bucket, an optional folder, the access key), checks the endpoint (https, or http to this computer
  only; no credentials, query or look-alike host in it), then puts a probe file twice with
  `If-None-Match: *` and refuses a bucket that lets the second put through
  (`StorageOverwritesError`) before any vault file is sent.
- `src/signatureV4.ts`: AWS Signature Version 4 with Web Crypto, checked against AWS's published
  examples. The body's real SHA-256 is signed, so a bucket refuses an upload cut short.
- `src/s3Storage.ts`: the four operations. A create is a put with `If-None-Match: *` (a `409`
  collision is sent again); a listing follows every continuation token and is refused when cut
  short, looping or past its limit; a read refuses a file past the limit by its declared length; a
  removal deletes one key, never a prefix. A refusal that the request's time was off sets the clock
  offset from the server's and sends the request once more.
- `src/s3Errors.ts` and `src/s3Listing.ts`: the server's XML read through schemas, with no entity
  expansion, and its refusals turned into the storage errors.

Its tests run the conformance suite from `@notorious/storage/conformance` against an in-process fake
S3 server (`tests/fakeS3Server.ts`), never a real account, and the hostile cases: a redirect, a
listing cut short, oversized or looping, a server that overwrites, answers slowly or drops partway
through, a clock an hour off, and look-alike or credential-bearing endpoints.
