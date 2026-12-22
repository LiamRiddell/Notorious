/**
 * @module
 * @notorious/storage-s3: the S3-compatible adapter of the storage interface (#1447, ADR-0333), for
 * a vault kept in a bucket on AWS S3, Cloudflare R2, Backblaze B2 or MinIO. It signs its requests
 * with SigV4 through `fetch` alone, with no SDK, and answers only `OpenStorage`, so whatever opens
 * it reaches the bucket through the storage interface. See README.md for its job and what it may
 * depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/storage-s3";

export { openS3Storage } from "./src/s3Storage.ts";
export { S3_OPTIONS, type S3StorageOptions } from "./src/s3Options.ts";
